/* ══════════════════════════════════════════
   CRMC Bridge — App Logic (ethers.js v5)
══════════════════════════════════════════ */

const API_BASE = 'http://localhost:3000/api';

const NETWORKS = {
  polygon: {
    chainId: '0x89', chainIdDec: 137,
    name: 'Polygon',
    rpc: 'https://polygon-rpc.com',
    crmc: '여기에_폴리곤_CRMC_주소',
    logo: 'assets/bridge-orb-polygon.png',
    explorer: 'https://polygonscan.com/tx/',
    color: '#8247e5', glow: 'rgba(130,71,229,0.4)'
  },
  bnb: {
    chainId: '0x38', chainIdDec: 56,
    name: 'BNB Chain',
    rpc: 'https://bsc-dataseed.binance.org',
    crmc: '여기에_BNB_CRMC_주소',
    logo: 'assets/bridge-orb-bnb.png',
    explorer: 'https://bscscan.com/tx/',
    color: '#f0b90b', glow: 'rgba(240,185,11,0.4)'
  }
};

const CRMC_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address, uint256) returns (bool)",
  "function decimals() view returns (uint8)"
];

// ── 앱 상태 ──
const app = {
  provider: null, signer: null,
  wallet: null, chainId: null,
  fromNet: 'polygon', toNet: 'bnb',
  currentReq: null, pollTimer: null,
  feeOpen: false
};

const $ = id => document.getElementById(id);

/* ══════════════════════════════════════════
   초기화
══════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', () => {
  initCanvas();
  initBridgeParticles();
  bindAll();
  fetchStatus();
  setInterval(fetchStatus, 20000);
  navbar_scroll();
});

function bindAll() {
  $('btnConnect').addEventListener('click', connectWallet);
  $('btnSwitch').addEventListener('click', switchDirection);
  $('btnBridge').addEventListener('click', onBridgeClick);
  $('btnMax').addEventListener('click', () => setAmount('max'));
  $('btnHalf').addEventListener('click', () => setAmount('half'));
  $('btnSubmitTx').addEventListener('click', onSubmitTx);
  $('amountInput').addEventListener('input', debounce(onAmountInput, 400));

  if (window.ethereum) {
    window.ethereum.on('accountsChanged', accs => {
      if (!accs.length) { app.wallet = null; updateWalletUI(); }
      else { app.wallet = accs[0]; updateWalletUI(); loadBalance(); }
    });
    window.ethereum.on('chainChanged', () => location.reload());
  }
}

function navbar_scroll() {
  window.addEventListener('scroll', () => {
    $('navbar').classList.toggle('scrolled', window.scrollY > 20);
  });
}

/* ══════════════════════════════════════════
   배경 캔버스 (파티클 + 연결선)
══════════════════════════════════════════ */
function initCanvas() {
  const canvas = $('bgCanvas');
  const ctx = canvas.getContext('2d');
  let W, H, pts = [];

  function resize() {
    W = canvas.width  = window.innerWidth;
    H = canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  function rand(a, b) { return a + Math.random() * (b - a); }

  // 포인트 생성
  for (let i = 0; i < 60; i++) {
    pts.push({
      x: rand(0, W), y: rand(0, H),
      vx: rand(-0.15, 0.15), vy: rand(-0.15, 0.15),
      r: rand(1, 2.5),
      color: Math.random() > 0.5 ? '#7c3aed' : '#f0b90b',
      alpha: rand(0.3, 0.8)
    });
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    // 연결선
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dx = pts[i].x - pts[j].x;
        const dy = pts[i].y - pts[j].y;
        const dist = Math.sqrt(dx*dx + dy*dy);
        if (dist < 130) {
          ctx.beginPath();
          ctx.strokeStyle = `rgba(124,58,237,${0.08 * (1 - dist/130)})`;
          ctx.lineWidth = 0.5;
          ctx.moveTo(pts[i].x, pts[i].y);
          ctx.lineTo(pts[j].x, pts[j].y);
          ctx.stroke();
        }
      }
    }
    // 포인트
    pts.forEach(p => {
      p.x += p.vx; p.y += p.vy;
      if (p.x < 0 || p.x > W) p.vx *= -1;
      if (p.y < 0 || p.y > H) p.vy *= -1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.color + Math.floor(p.alpha * 255).toString(16).padStart(2,'0');
      ctx.fill();
    });
    requestAnimationFrame(draw);
  }
  draw();
}

/* ── 브릿지 터널 파티클 ── */
function initBridgeParticles() {
  const cont = $('bridgeParticles');
  if (!cont) return;
  for (let i = 0; i < 6; i++) {
    const p = document.createElement('div');
    Object.assign(p.style, {
      position: 'absolute',
      width: '4px', height: '4px',
      borderRadius: '50%',
      background: `hsl(${260 + Math.random()*40},80%,70%)`,
      top: `${30 + Math.random()*40}%`,
      left: '0%',
      animation: `arrowMove ${1.5 + Math.random()*2}s ease-in-out ${Math.random()*2}s infinite`,
      opacity: '0'
    });
    cont.appendChild(p);
  }
}

/* ══════════════════════════════════════════
   지갑 연결
══════════════════════════════════════════ */
async function connectWallet() {
  if (!window.ethereum) {
    toast('MetaMask가 필요합니다.', 'error'); return;
  }
  $('btnConnect').innerHTML = `<span class="spinner"></span>`;
  try {
    const accs = await window.ethereum.request({ method: 'eth_requestAccounts' });
    app.provider = new ethers.providers.Web3Provider(window.ethereum);
    app.signer   = app.provider.getSigner();
    app.wallet   = accs[0];
    const net    = await app.provider.getNetwork();
    app.chainId  = net.chainId;

    if (app.chainId === NETWORKS.bnb.chainIdDec) {
      app.fromNet = 'bnb'; app.toNet = 'polygon';
    } else {
      app.fromNet = 'polygon'; app.toNet = 'bnb';
    }
    updateWalletUI();
    updateNetworkUI();
    await loadBalance();
    toast('지갑 연결 완료!', 'success');
  } catch (e) {
    toast(e.message || '연결 실패', 'error');
    $('btnConnect').innerHTML = `
      <span class="btn-connect-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="2" y="5" width="20" height="14" rx="2"/>
          <path d="M16 12h2"/>
        </svg>
      </span>
      <span id="walletLabel">Connect Wallet</span>`;
  }
}

function updateWalletUI() {
  const lbl = app.wallet
    ? app.wallet.slice(0,6) + '...' + app.wallet.slice(-4)
    : 'Connect Wallet';
  $('btnConnect').innerHTML = `
    <span class="btn-connect-icon">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <rect x="2" y="5" width="20" height="14" rx="2"/>
        <path d="M16 12h2"/>
      </svg>
    </span>
    <span>${lbl}</span>`;

  if (app.wallet) {
    $('fromAddress').textContent = app.wallet.slice(0,8)+'...'+app.wallet.slice(-6);
    $('toAddress').value = app.wallet;
    $('btnBridgeLabel').textContent = 'Bridge Now';
    $('btnBridge').disabled = false;
  }
}

/* ══════════════════════════════════════════
   네트워크 UI
══════════════════════════════════════════ */
function updateNetworkUI() {
  const from = NETWORKS[app.fromNet];
  const to   = NETWORKS[app.toNet];

  $('fromNetLogo').src  = from.logo;
  $('fromNetName').textContent = from.name;
  $('fromNetGlow').style.background = from.glow;

  $('toNetLogo').src   = to.logo;
  $('toNetName').textContent  = to.name;
  $('toNetGlow').style.background = to.glow;

  $('routeFrom').textContent = from.name;
  $('routeTo').textContent   = to.name;
}

function switchDirection() {
  [app.fromNet, app.toNet] = [app.toNet, app.fromNet];
  updateNetworkUI();
  loadBalance();
  $('amountInput').value = '';
  $('receiveAmount').textContent = '0.00000000';
  $('feeVal').textContent = '—';
  $('receiveTotal').textContent = '—';
  $('amountUSD').textContent = '≈ $0.00';
}

/* ══════════════════════════════════════════
   잔액 & 상태
══════════════════════════════════════════ */
async function loadBalance() {
  if (!app.wallet) return;
  try {
    const net = NETWORKS[app.fromNet];
    const prov = new ethers.providers.JsonRpcProvider(net.rpc);
    const c    = new ethers.Contract(net.crmc, CRMC_ABI, prov);
    const bal  = await c.balanceOf(app.wallet);
    $('fromBalance').textContent =
      parseFloat(ethers.utils.formatUnits(bal, 8)).toLocaleString('en-US', {maximumFractionDigits: 4});
  } catch { $('fromBalance').textContent = 'Error'; }
}

async function fetchStatus() {
  try {
    const r = await fetch(`${API_BASE}/status`);
    const d = await r.json();
    if (d.online) {
      $('liveBadge').style.display = 'flex';
      $('liqPolygon').textContent =
        parseFloat(d.polygon.balanceFormatted).toLocaleString('en-US',{maximumFractionDigits:0}) + ' CRMC';
      $('liqBNB').textContent =
        parseFloat(d.bnb.balanceFormatted).toLocaleString('en-US',{maximumFractionDigits:0}) + ' CRMC';

      const total = parseFloat(d.polygon.balanceFormatted) + parseFloat(d.bnb.balanceFormatted);
      const polyPct = total > 0 ? (parseFloat(d.polygon.balanceFormatted)/total*100).toFixed(1) : 50;
      const bnbPct  = total > 0 ? (parseFloat(d.bnb.balanceFormatted)/total*100).toFixed(1)     : 50;
      $('polyBar').style.width = polyPct + '%';
      $('bnbBar').style.width  = bnbPct  + '%';
      $('polyPct').textContent = polyPct + '%';
      $('bnbPct').textContent  = bnbPct  + '%';

      const tvl = (parseFloat(d.polygon.balanceFormatted) + parseFloat(d.bnb.balanceFormatted));
      $('statTvl').textContent = tvl.toLocaleString('en-US',{maximumFractionDigits:0}) + ' CRMC';
    }
  } catch { $('liveBadge').style.display = 'none'; }
}

/* ══════════════════════════════════════════
   수량 입력
══════════════════════════════════════════ */
async function setAmount(mode) {
  if (!app.wallet) return;
  try {
    const net  = NETWORKS[app.fromNet];
    const prov = new ethers.providers.JsonRpcProvider(net.rpc);
    const c    = new ethers.Contract(net.crmc, CRMC_ABI, prov);
    const bal  = await c.balanceOf(app.wallet);
    const val  = mode === 'max' ? bal : bal.div(2);
    $('amountInput').value = ethers.utils.formatUnits(val, 8);
    onAmountInput();
  } catch { toast('잔액 조회 실패', 'error'); }
}

async function onAmountInput() {
  const val = $('amountInput').value;
  if (!val || parseFloat(val) <= 0) {
    $('receiveAmount').textContent = '0.00000000';
    $('feeVal').textContent = '—';
    $('receiveTotal').textContent = '—';
    $('amountUSD').textContent = '≈ $0.00';
    return;
  }
  try {
    const raw = ethers.utils.parseUnits(val, 8).toString();
    const r   = await fetch(`${API_BASE}/bridge/estimate?amount=${raw}`);
    const d   = await r.json();
    const net = parseFloat(ethers.utils.formatUnits(d.netAmount, 8));
    const fee = parseFloat(ethers.utils.formatUnits(d.fee, 8));

    $('receiveAmount').textContent = net.toFixed(8);
    $('feeVal').textContent = fee.toFixed(8) + ' CRMC';
    $('receiveTotal').textContent = net.toFixed(8) + ' CRMC';
    $('amountUSD').textContent = '≈ Calculating...';
  } catch {
    $('receiveAmount').textContent = '0.00000000';
  }
}

/* ══════════════════════════════════════════
   수수료 토글
══════════════════════════════════════════ */
window.toggleFeeDetail = function() {
  app.feeOpen = !app.feeOpen;
  $('feeBody').classList.toggle('open', app.feeOpen);
  $('feeChevron').classList.toggle('open', app.feeOpen);
};

/* ══════════════════════════════════════════
   브릿지 실행
══════════════════════════════════════════ */
async function onBridgeClick() {
  if (!app.wallet) { connectWallet(); return; }

  const toAddr  = $('toAddress').value.trim();
  const amount  = $('amountInput').value.trim();

  if (!ethers.utils.isAddress(toAddr)) {
    toast('받는 주소가 올바르지 않습니다.', 'error'); return;
  }
  if (!amount || parseFloat(amount) <= 0) {
    toast('수량을 입력해주세요.', 'error'); return;
  }

  const fromNet = NETWORKS[app.fromNet];
  if (app.chainId !== fromNet.chainIdDec) {
    try { await switchNetwork(fromNet.chainId); }
    catch { toast(`${fromNet.name}으로 네트워크를 전환해주세요.`, 'error'); return; }
  }

  const rawAmt = ethers.utils.parseUnits(amount, 8).toString();
  const dir    = `${app.fromNet}_to_${app.toNet}`;

  $('btnBridgeLabel').textContent = 'Processing...';
  $('btnBridge').disabled = true;

  try {
    const res  = await fetch(`${API_BASE}/bridge/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fromAddress: app.wallet,
        toAddress: toAddr,
        amount: rawAmt,
        direction: dir
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    app.currentReq = data;
    showProgressUI(data);
    await autoSendWithMetaMask(data, fromNet, rawAmt);

  } catch (e) {
    toast(e.message || '브릿지 요청 실패', 'error');
    $('btnBridgeLabel').textContent = 'Bridge Now';
    $('btnBridge').disabled = false;
  }
}

async function autoSendWithMetaMask(reqData, fromNet, rawAmt) {
  try {
    const contract = new ethers.Contract(fromNet.crmc, CRMC_ABI, app.signer);
    toast('MetaMask 승인을 확인해주세요.', 'info');
    const tx = await contract.transfer(reqData.operatorReceiveAddress, rawAmt);
    toast('트랜잭션 전송됨!', 'success');
    $('txHashInput').value = tx.hash;
    await submitTxToServer(reqData.requestId, tx.hash);
    setStep(2, 'done', 'Confirmed');
    setStep(3, 'active', 'Processing');
    updateProgress(75);
    startPolling(reqData.requestId);
  } catch (e) {
    if (e.code === 4001) toast('트랜잭션이 거절되었습니다. TX 해시를 수동 입력하세요.', 'error');
    else toast('자동 전송 실패. 수동으로 전송 후 TX 해시를 입력하세요.', 'error');
  }
}

/* ══════════════════════════════════════════
   진행 UI
══════════════════════════════════════════ */
function showProgressUI(reqData) {
  $('mainActionArea').style.display = 'none';
  $('progressArea').style.display   = 'block';
  $('depositAddr').textContent       = reqData.operatorReceiveAddress;
  $('pStep1Desc').textContent =
    `Send ${ethers.utils.formatUnits(reqData.amountToSend, 8)} CRMC to operator`;
  setStep(1, 'active', 'In Progress');
  updateProgress(25);
}

function setStep(n, state, label) {
  const el = $(`pStep${n}`);
  el.className = `step-item ${state}`;
  $(`pStep${n}Badge`).textContent = label;
}

function updateProgress(pct) {
  $('progressFill').style.width = pct + '%';
}

/* ══════════════════════════════════════════
   TX 제출
══════════════════════════════════════════ */
async function onSubmitTx() {
  const hash = $('txHashInput').value.trim();
  if (!hash || !hash.startsWith('0x') || hash.length !== 66) {
    toast('올바른 TX 해시를 입력해주세요.', 'error'); return;
  }
  if (!app.currentReq) { toast('브릿지 요청이 없습니다.', 'error'); return; }
  try {
    await submitTxToServer(app.currentReq.requestId, hash);
    setStep(1, 'done', 'Sent');
    setStep(2, 'active', 'Confirming');
    updateProgress(50);
    startPolling(app.currentReq.requestId);
    toast('TX 제출 완료! 확인 중...', 'info');
  } catch (e) { toast(e.message, 'error'); }
}

async function submitTxToServer(reqId, txHash) {
  const r = await fetch(`${API_BASE}/bridge/submit-tx`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: reqId, txHash })
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
}

/* ══════════════════════════════════════════
   폴링
══════════════════════════════════════════ */
function startPolling(reqId) {
  if (app.pollTimer) clearInterval(app.pollTimer);
  app.pollTimer = setInterval(async () => {
    try {
      const r = await fetch(`${API_BASE}/bridge/status/${reqId}`);
      const d = await r.json();
      switch(d.status) {
        case 'confirming':
          setStep(2, 'active', 'Confirming');
          updateProgress(50);
          break;
        case 'processing':
          setStep(2, 'done', 'Confirmed');
          setStep(3, 'active', 'Sending');
          updateProgress(75);
          break;
        case 'completed':
          clearInterval(app.pollTimer);
          setStep(3, 'done', 'Done');
          setStep(4, 'done', 'Complete');
          updateProgress(100);
          setTimeout(() => showComplete(d), 600);
          break;
        case 'failed':
          clearInterval(app.pollTimer);
          toast('브릿지 실패: ' + (d.error||''), 'error');
          $('btnBridgeLabel').textContent = 'Bridge Now';
          $('btnBridge').disabled = false;
          break;
      }
    } catch {/* 무시 */}
  }, 4000);
}

function showComplete(data) {
  $('progressArea').style.display = 'none';
  $('completeArea').style.display = 'block';
  const amt = parseFloat(ethers.utils.formatUnits(data.netAmount, 8)).toLocaleString();
  $('completeDesc').textContent =
    `${amt} CRMC → ${NETWORKS[app.toNet].name} 지갑 도착 완료`;
  if (data.releaseTxHash) {
    $('viewTxBtn').href = NETWORKS[app.toNet].explorer + data.releaseTxHash;
    $('viewTxBtn').style.display = 'flex';
  }
  toast('🎉 브릿지 완료!', 'success');
  loadBalance();
}

/* ══════════════════════════════════════════
   유틸리티
══════════════════════════════════════════ */
window.resetBridge = function() {
  if (app.pollTimer) clearInterval(app.pollTimer);
  app.currentReq = null;
  $('progressArea').style.display = 'none';
  $('completeArea').style.display = 'none';
  $('mainActionArea').style.display = 'block';
  $('amountInput').value = '';
  $('txHashInput').value = '';
  $('receiveAmount').textContent = '0.00000000';
  $('btnBridgeLabel').textContent = 'Bridge Now';
  $('btnBridge').disabled = false;
  updateProgress(0);
  fetchStatus(); loadBalance();
};

window.useOwnAddress = function() {
  if (app.wallet) $('toAddress').value = app.wallet;
};

window.pasteAddress = async function() {
  try {
    const txt = await navigator.clipboard.readText();
    $('toAddress').value = txt;
  } catch { toast('클립보드 접근 실패', 'error'); }
};

window.copyDepositAddr = function() {
  const addr = $('depositAddr').textContent;
  navigator.clipboard.writeText(addr);
  toast('주소 복사 완료!', 'success');
};

async function switchNetwork(chainId) {
  await window.ethereum.request({
    method: 'wallet_switchEthereumChain',
    params: [{ chainId }]
  });
  const n = await app.provider.getNetwork();
  app.chainId = n.chainId;
}

/* ── FAQ ── */
window.toggleFaq = function(btn) {
  const answer = btn.nextElementSibling;
  const isOpen = answer.classList.contains('open');
  document.querySelectorAll('.faq-a').forEach(a => a.classList.remove('open'));
  document.querySelectorAll('.faq-q').forEach(q => q.classList.remove('open'));
  if (!isOpen) { answer.classList.add('open'); btn.classList.add('open'); }
};

/* ── 토스트 ── */
function toast(msg, type = 'info') {
  const icons = { success:'✅', error:'❌', info:'ℹ️' };
  const el = document.createElement('div');
  el.className = `toast-item ${type}`;
  el.innerHTML = `
    <span class="toast-icon">${icons[type]||'ℹ️'}</span>
    <span>${msg}</span>
    <button class="toast-close" onclick="this.parentElement.remove()">✕</button>`;
  $('toastContainer').appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

/* ── 디바운스 ── */
function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
