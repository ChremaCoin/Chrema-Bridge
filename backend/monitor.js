import { ethers } from 'ethers';
import { polygonProvider, bnbProvider, CRMC_ABI } from './wallet.js';
import { processBridgeRequest } from './server.js';
import dotenv from 'dotenv';
dotenv.config();

// 처리된 TX 해시 저장 (실제 운영시 DB로 대체 필요)
const processedTxMap = new Set();

// Polygon → BNB 방향 모니터링
// 사용자가 운영자 지갑으로 CRMC 전송 시 감지
export async function startMonitor() {
  console.log('🔍 브릿지 모니터 시작...');

  const polygonCRMC = new ethers.Contract(
    process.env.POLYGON_CRMC_ADDRESS,
    CRMC_ABI,
    polygonProvider
  );
  const bnbCRMC = new ethers.Contract(
    process.env.BNB_CRMC_ADDRESS,
    CRMC_ABI,
    bnbProvider
  );

  // Polygon → 운영자 지갑으로 들어오는 Transfer 감지
  polygonCRMC.on('Transfer', async (from, to, amount, event) => {
    if (to.toLowerCase() !== process.env.POLYGON_OPERATOR_ADDRESS.toLowerCase()) return;
    if (processedTxMap.has(event.log.transactionHash)) return;

    console.log(`📥 Polygon Transfer 감지: ${from} → ${amount} CRMC`);

    try {
      // 블록 확인 대기 (reorg 방어)
      await waitForConfirmations(
        polygonProvider,
        event.log.blockNumber,
        parseInt(process.env.CONFIRM_BLOCKS_POLYGON)
      );

      processedTxMap.add(event.log.transactionHash);

      // 해당 TX의 메모(data)에서 목적지 체인/주소 파싱
      // 실제로는 TX input data 또는 별도 API 호출로 확인
      // 여기서는 서버의 pendingRequests에서 매칭
      await processBridgeRequest({
        txHash: event.log.transactionHash,
        from,
        amount,
        direction: 'polygon_to_bnb'
      });

    } catch (err) {
      console.error('❌ Polygon 이벤트 처리 오류:', err);
    }
  });

  // BNB → 운영자 지갑으로 들어오는 Transfer 감지
  bnbCRMC.on('Transfer', async (from, to, amount, event) => {
    if (to.toLowerCase() !== process.env.BNB_OPERATOR_ADDRESS.toLowerCase()) return;
    if (processedTxMap.has(event.log.transactionHash)) return;

    console.log(`📥 BNB Transfer 감지: ${from} → ${amount} CRMC`);

    try {
      await waitForConfirmations(
        bnbProvider,
        event.log.blockNumber,
        parseInt(process.env.CONFIRM_BLOCKS_BNB)
      );

      processedTxMap.add(event.log.transactionHash);

      await processBridgeRequest({
        txHash: event.log.transactionHash,
        from,
        amount,
        direction: 'bnb_to_polygon'
      });

    } catch (err) {
      console.error('❌ BNB 이벤트 처리 오류:', err);
    }
  });
}

// 블록 확인 대기 함수
async function waitForConfirmations(provider, targetBlock, confirmations) {
  return new Promise((resolve) => {
    const check = async () => {
      const currentBlock = await provider.getBlockNumber();
      if (currentBlock >= targetBlock + confirmations) {
        resolve();
      } else {
        setTimeout(check, 3000);
      }
    };
    check();
  });
}
