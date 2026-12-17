/** Names of networks a wallet may be on when Hedgora asks it to switch: the Top up sources and the common mainnets. */
const NAMES: Record<number, string> = {
  1: 'Ethereum', 10: 'OP Mainnet', 56: 'BNB Smart Chain', 100: 'Gnosis', 137: 'Polygon', 8453: 'Base', 42161: 'Arbitrum One', 43114: 'Avalanche', 59144: 'Linea',
  11155111: 'Ethereum Sepolia', 84532: 'Base Sepolia', 421614: 'Arbitrum Sepolia', 11155420: 'OP Sepolia', 43113: 'Avalanche Fuji',
};
export const chainName = (id: number | null | undefined) => (id == null ? 'Unknown network' : NAMES[id] ?? `Chain ${id}`);
