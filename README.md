# CRMC Bridge

Polygon과 BNB Chain 사이에서 **CRMC** 토큰을 교환하는 크로스체인 브릿지 애플리케이션입니다.

운영자 지갑 기반의 중앙화 브릿지 방식으로, 사용자가 출발 체인에서 운영자 지갑으로 CRMC를 전송하면 목적지 체인에서 수수료를 제외한 금액이 자동으로 릴리즈됩니다.

## 주요 기능

- **양방향 브릿지** — Polygon ↔ BNB Chain
- **MetaMask 연동** — 지갑 연결, 네트워크 전환, 토큰 전송
- **실시간 유동성 조회** — 체인별 운영자 잔액 및 TVL 표시
- **수수료 미리보기** — 브릿지 전 수수료·수령량 계산
- **온체인 모니터링** — Transfer 이벤트 자동 감지 및 처리
- **진행 상태 추적** — 입금 → 확인 → 릴리즈 단계별 UI

## 기술 스택

| 구분 | 기술 |
|------|------|
| Backend | Node.js, Express, ethers.js v6 |
| Frontend | HTML, CSS, JavaScript, ethers.js v5 (CDN) |
| Wallet | MetaMask |
| Chains | Polygon (137), BNB Chain (56) |

## 프로젝트 구조

```
CRMC_BRIDGE/
├── backend/
│   ├── server.js      # Express API 서버 & 브릿지 로직
│   ├── monitor.js     # 온체인 Transfer 이벤트 모니터
│   ├── wallet.js      # Provider, Wallet, 컨트랙트 설정
│   └── .env           # 환경 변수 (Git에 포함하지 않음)
├── frontend/
│   ├── index.html     # 메인 UI
│   ├── style.css      # 스타일
│   ├── app.js         # 프론트엔드 로직
│   └── assets/        # 이미지 에셋
├── package.json
├── README.md
└── LICENSE
```

## 브릿지 흐름

```
1. 사용자 → API에 브릿지 요청 등록
2. 사용자 → 출발 체인 운영자 지갑으로 CRMC 전송 (MetaMask)
3. 서버 → TX 확인 및 블록 컨펌 대기
4. 서버 → 목적지 체인에서 수수료 차감 후 CRMC 릴리즈
5. 사용자 → 완료 상태 확인
```

## 사전 요구사항

- [Node.js](https://nodejs.org/) 18 이상
- MetaMask 브라우저 확장 프로그램
- Polygon / BNB Chain RPC 접근
- 양쪽 체인에 CRMC 유동성을 보유한 운영자 지갑

## 설치

```bash
git clone https://github.com/YOUR_USERNAME/CRMC_BRIDGE.git
cd CRMC_BRIDGE
npm install
```

## 환경 설정

`backend/.env` 파일을 생성하고 아래 값을 설정합니다.

```env
# 운영자 지갑 (양쪽 체인 동일 키 사용)
OPERATOR_PRIVATE_KEY=your_private_key_here

# Polygon
POLYGON_RPC=https://polygon-rpc.com
POLYGON_CRMC_ADDRESS=0x...
POLYGON_OPERATOR_ADDRESS=0x...

# BNB Chain
BNB_RPC=https://bsc-dataseed.binance.org
BNB_CRMC_ADDRESS=0x...
BNB_OPERATOR_ADDRESS=0x...

# 브릿지 설정
BRIDGE_FEE_RATE=30              # 30 = 0.3%
MIN_BRIDGE_AMOUNT=100000000     # 최소 1 CRMC (8 decimals)
MAX_BRIDGE_AMOUNT=100000000000000
CONFIRM_BLOCKS_POLYGON=20
CONFIRM_BLOCKS_BNB=15

PORT=3000
```

> **주의:** `OPERATOR_PRIVATE_KEY`는 절대 Git에 커밋하지 마세요. `.gitignore`에 `.env`가 포함되어 있습니다.

### 프론트엔드 설정

`frontend/app.js` 상단의 `NETWORKS` 객체에서 CRMC 컨트랙트 주소와 API URL을 설정합니다.

```javascript
const API_BASE = 'http://localhost:3000/api';

const NETWORKS = {
  polygon: {
    crmc: '0x...',  // Polygon CRMC 주소
    // ...
  },
  bnb: {
    crmc: '0x...',  // BNB Chain CRMC 주소
    // ...
  }
};
```

## 실행

### API 서버

```bash
npm start
```

서버가 `http://localhost:3000`에서 실행됩니다.

### 온체인 모니터 (선택)

별도 터미널에서 Transfer 이벤트 자동 감지를 실행합니다.

```bash
npm run monitor
```

> `monitor.js`는 `server.js`와 함께 동작하도록 설계되어 있습니다. 프로덕션 환경에서는 단일 프로세스로 통합하거나 PM2 등으로 관리하는 것을 권장합니다.

### 프론트엔드

정적 파일 서버로 `frontend/` 디렉터리를 제공합니다.

```bash
npx serve frontend
```

브라우저에서 표시된 URL(예: `http://localhost:3000`)로 접속합니다.

## API 엔드포인트

| Method | Endpoint | 설명 |
|--------|----------|------|
| `GET` | `/api/status` | 서버 상태 및 운영자 잔액 조회 |
| `POST` | `/api/bridge/request` | 브릿지 요청 등록 |
| `POST` | `/api/bridge/submit-tx` | 사용자 TX 해시 제출 |
| `GET` | `/api/bridge/status/:requestId` | 요청 상태 조회 |
| `GET` | `/api/bridge/estimate?amount=` | 수수료 미리 계산 |

### 브릿지 요청 예시

```bash
curl -X POST http://localhost:3000/api/bridge/request \
  -H "Content-Type: application/json" \
  -d '{
    "fromAddress": "0x...",
    "toAddress": "0x...",
    "amount": "1000000000",
    "direction": "polygon_to_bnb"
  }'
```

## 보안 고려사항

- API에 Rate Limiting 적용 (분당 30요청)
- 블록 컨펌 대기로 reorg 방어
- 운영자 프라이빗 키는 서버 환경 변수로만 관리
- 브릿지 요청 30분 만료 처리

## 프로덕션 배포 시 참고

현재 구현은 인메모리(`Map`)로 요청을 저장합니다. 프로덕션 환경에서는 다음을 권장합니다.

- PostgreSQL / Redis 등 영구 저장소 도입
- HTTPS 및 CORS origin 제한
- 모니터와 API 서버 프로세스 통합
- 로깅·알림·백업 운영자 지갑 구성

## 라이선스

[MIT License](LICENSE)
