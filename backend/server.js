import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { ethers } from 'ethers';
import {
  polygonCRMC, bnbCRMC,
  polygonWallet, bnbWallet,
  getOperatorBalances
} from './wallet.js';
import dotenv from 'dotenv';
dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// Rate Limiting (DoS 방어)
const limiter = rateLimit({
  windowMs: 60 * 1000, // 1분
  max: 30,             // 분당 30요청
  message: { error: '요청이 너무 많습니다. 잠시 후 시도해주세요.' }
});
app.use('/api/', limiter);

// 대기 중인 브릿지 요청 임시 저장 (실제 운영시 DB 사용)
const pendingRequests = new Map();
const completedRequests = new Map();

const DECIMALS      = 8n;
const UNIT          = 10n ** DECIMALS;
const FEE_RATE      = BigInt(process.env.BRIDGE_FEE_RATE);      // 30 = 0.3%
const MIN_AMOUNT    = BigInt(process.env.MIN_BRIDGE_AMOUNT);
const MAX_AMOUNT    = BigInt(process.env.MAX_BRIDGE_AMOUNT);

// ──────────────────────────────────────────────
// 수수료 계산
// ──────────────────────────────────────────────
function calcFee(amount) {
  const fee = (amount * FEE_RATE) / 10000n;
  const net = amount - fee;
  return { fee, net };
}

// ──────────────────────────────────────────────
// API: 브릿지 상태 조회
// ──────────────────────────────────────────────
app.get('/api/status', async (req, res) => {
  try {
    const balances = await getOperatorBalances();
    res.json({
      online: true,
      polygon: {
        balance: balances.polygon.toString(),
        balanceFormatted: ethers.formatUnits(balances.polygon, 8)
      },
      bnb: {
        balance: balances.bnb.toString(),
        balanceFormatted: ethers.formatUnits(balances.bnb, 8)
      },
      feeRate: FEE_RATE.toString(),
      minAmount: MIN_AMOUNT.toString(),
      maxAmount: MAX_AMOUNT.toString()
    });
  } catch (err) {
    res.status(500).json({ online: false, error: err.message });
  }
});

// ──────────────────────────────────────────────
// API: 브릿지 요청 등록
// ──────────────────────────────────────────────
app.post('/api/bridge/request', async (req, res) => {
  const { fromAddress, toAddress, amount, direction } = req.body;

  // 입력 검증
  if (!ethers.isAddress(fromAddress) || !ethers.isAddress(toAddress)) {
    return res.status(400).json({ error: '유효하지 않은 지갑 주소입니다.' });
  }
  if (!['polygon_to_bnb', 'bnb_to_polygon'].includes(direction)) {
    return res.status(400).json({ error: '유효하지 않은 방향입니다.' });
  }

  const amountBig = BigInt(amount);
  if (amountBig < MIN_AMOUNT) {
    return res.status(400).json({ error: `최소 교환량은 ${ethers.formatUnits(MIN_AMOUNT, 8)} CRMC입니다.` });
  }
  if (amountBig > MAX_AMOUNT) {
    return res.status(400).json({ error: `최대 교환량은 ${ethers.formatUnits(MAX_AMOUNT, 8)} CRMC입니다.` });
  }

  // 운영자 잔액 확인
  const balances = await getOperatorBalances();
  const { fee, net } = calcFee(amountBig);
  const targetBalance = direction === 'polygon_to_bnb' ? balances.bnb : balances.polygon;

  if (targetBalance < net) {
    return res.status(503).json({ error: '현재 해당 방향의 유동성이 부족합니다. 관리자에게 문의하세요.' });
  }

  // 요청 ID 생성
  const requestId = ethers.keccak256(
    ethers.toUtf8Bytes(`${fromAddress}${toAddress}${amount}${direction}${Date.now()}`)
  );

  // 운영자 수신 주소 결정
  const operatorReceiveAddress = direction === 'polygon_to_bnb'
    ? process.env.POLYGON_OPERATOR_ADDRESS
    : process.env.BNB_OPERATOR_ADDRESS;

  const request = {
    requestId,
    fromAddress,
    toAddress,
    amount: amountBig.toString(),
    fee: fee.toString(),
    netAmount: net.toString(),
    direction,
    operatorReceiveAddress,
    status: 'pending_deposit',   // 사용자 입금 대기
    createdAt: Date.now(),
    expiredAt: Date.now() + 30 * 60 * 1000  // 30분 만료
  };

  pendingRequests.set(requestId, request);

  // 30분 후 만료 처리
  setTimeout(() => {
    const r = pendingRequests.get(requestId);
    if (r && r.status === 'pending_deposit') {
      r.status = 'expired';
      pendingRequests.delete(requestId);
    }
  }, 30 * 60 * 1000);

  res.json({
    requestId,
    operatorReceiveAddress,
    amountToSend: amount,
    fee: fee.toString(),
    netAmount: net.toString(),
    expiresAt: request.expiredAt,
    message: `운영자 지갑(${operatorReceiveAddress})으로 ${ethers.formatUnits(amountBig, 8)} CRMC를 전송하세요.`
  });
});

// ──────────────────────────────────────────────
// API: TX 해시 제출 (사용자가 전송 후 알림)
// ──────────────────────────────────────────────
app.post('/api/bridge/submit-tx', async (req, res) => {
  const { requestId, txHash } = req.body;

  const request = pendingRequests.get(requestId);
  if (!request) {
    return res.status(404).json({ error: '요청을 찾을 수 없거나 만료되었습니다.' });
  }
  if (request.status !== 'pending_deposit') {
    return res.status(400).json({ error: `현재 상태: ${request.status}` });
  }

  request.userTxHash = txHash;
  request.status = 'confirming';

  res.json({ message: '트랜잭션 확인 중입니다. 잠시 기다려주세요.', status: 'confirming' });

  // 비동기로 처리 (응답 후 실행)
  confirmAndRelease(request).catch(console.error);
});

// ──────────────────────────────────────────────
// TX 확인 및 릴리즈 처리
// ──────────────────────────────────────────────
async function confirmAndRelease(request) {
  const provider = request.direction === 'polygon_to_bnb' ? polygonCRMC.runner.provider : bnbCRMC.runner.provider;
  const confirmBlocks = request.direction === 'polygon_to_bnb'
    ? parseInt(process.env.CONFIRM_BLOCKS_POLYGON)
    : parseInt(process.env.CONFIRM_BLOCKS_BNB);

  try {
    // TX 영수증 확인
    let receipt = null;
    let attempts = 0;
    while (!receipt && attempts < 60) {
      receipt = await provider.getTransactionReceipt(request.userTxHash);
      if (!receipt) {
        await new Promise(r => setTimeout(r, 5000));
        attempts++;
      }
    }
    if (!receipt) throw new Error('TX 영수증을 찾을 수 없습니다.');
    if (!receipt.status) throw new Error('TX가 실패했습니다.');

    // 블록 확인 대기
    const currentBlock = await provider.getBlockNumber();
    const needed = receipt.blockNumber + confirmBlocks - currentBlock;
    if (needed > 0) {
      await new Promise(r => setTimeout(r, needed * 2500)); // 평균 블록타임
    }

    request.status = 'processing';

    // 반대 체인으로 전송
    const netAmount = BigInt(request.netAmount);
    let releaseTx;

    if (request.direction === 'polygon_to_bnb') {
      releaseTx = await bnbCRMC.transfer(request.toAddress, netAmount);
    } else {
      releaseTx = await polygonCRMC.transfer(request.toAddress, netAmount);
    }

    await releaseTx.wait(1);

    request.status = 'completed';
    request.releaseTxHash = releaseTx.hash;
    request.completedAt = Date.now();

    pendingRequests.delete(request.requestId);
    completedRequests.set(request.requestId, request);

    console.log(`✅ 브릿지 완료: ${request.requestId} | Release TX: ${releaseTx.hash}`);

  } catch (err) {
    request.status = 'failed';
    request.error = err.message;
    console.error(`❌ 브릿지 실패: ${request.requestId}`, err);
  }
}

// 모니터링에서 호출되는 자동 처리 함수
export async function processBridgeRequest({ txHash, from, amount, direction }) {
  // pendingRequests에서 매칭되는 요청 찾기
  for (const [id, req] of pendingRequests) {
    if (
      req.fromAddress.toLowerCase() === from.toLowerCase() &&
      req.direction === direction &&
      req.status === 'pending_deposit'
    ) {
      req.userTxHash = txHash;
      req.status = 'confirming';
      await confirmAndRelease(req);
      return;
    }
  }
}

// ──────────────────────────────────────────────
// API: 요청 상태 조회
// ──────────────────────────────────────────────
app.get('/api/bridge/status/:requestId', (req, res) => {
  const { requestId } = req.params;
  const request = pendingRequests.get(requestId) || completedRequests.get(requestId);

  if (!request) {
    return res.status(404).json({ error: '요청을 찾을 수 없습니다.' });
  }

  res.json({
    requestId: request.requestId,
    status: request.status,
    direction: request.direction,
    amount: request.amount,
    netAmount: request.netAmount,
    fee: request.fee,
    fromAddress: request.fromAddress,
    toAddress: request.toAddress,
    userTxHash: request.userTxHash || null,
    releaseTxHash: request.releaseTxHash || null,
    createdAt: request.createdAt,
    completedAt: request.completedAt || null,
    error: request.error || null
  });
});

// ──────────────────────────────────────────────
// API: 수수료 미리 계산
// ──────────────────────────────────────────────
app.get('/api/bridge/estimate', (req, res) => {
  const { amount } = req.query;
  try {
    const amountBig = BigInt(amount);
    const { fee, net } = calcFee(amountBig);
    res.json({
      amount: amountBig.toString(),
      fee: fee.toString(),
      netAmount: net.toString(),
      feePercent: (Number(FEE_RATE) / 100).toFixed(2) + '%'
    });
  } catch {
    res.status(400).json({ error: '유효하지 않은 금액입니다.' });
  }
});

app.listen(process.env.PORT, () => {
  console.log(`🚀 CRMC Bridge 서버 실행 중: http://localhost:${process.env.PORT}`);
});
