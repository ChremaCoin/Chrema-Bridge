import { ethers } from 'ethers';
import dotenv from 'dotenv';
dotenv.config();

// CRMC ABI (필요한 함수만 포함)
export const CRMC_ABI = [
  "function transfer(address recipient, uint256 amount) external returns (bool)",
  "function transferFrom(address sender, address recipient, uint256 amount) external returns (bool)",
  "function balanceOf(address account) external view returns (uint256)",
  "function allowance(address owner, address spender) external view returns (uint256)",
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function decimals() external view returns (uint8)",
  "event Transfer(address indexed from, address indexed to, uint256 value)"
];

// Polygon Provider & Wallet
export const polygonProvider = new ethers.JsonRpcProvider(process.env.POLYGON_RPC);
export const bnbProvider     = new ethers.JsonRpcProvider(process.env.BNB_RPC);

export const polygonWallet = new ethers.Wallet(
  process.env.OPERATOR_PRIVATE_KEY,
  polygonProvider
);
export const bnbWallet = new ethers.Wallet(
  process.env.OPERATOR_PRIVATE_KEY,
  bnbProvider
);

// 컨트랙트 인스턴스
export const polygonCRMC = new ethers.Contract(
  process.env.POLYGON_CRMC_ADDRESS,
  CRMC_ABI,
  polygonWallet
);
export const bnbCRMC = new ethers.Contract(
  process.env.BNB_CRMC_ADDRESS,
  CRMC_ABI,
  bnbWallet
);

// 운영자 잔액 조회
export async function getOperatorBalances() {
  const [polygonBalance, bnbBalance] = await Promise.all([
    polygonCRMC.balanceOf(process.env.POLYGON_OPERATOR_ADDRESS),
    bnbCRMC.balanceOf(process.env.BNB_OPERATOR_ADDRESS)
  ]);
  return {
    polygon: polygonBalance,
    bnb: bnbBalance
  };
}
