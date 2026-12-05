/**
 * Stork signed price updates for StorkPriceAdapter / ProtectionManager.executeProtectionWithPrice.
 *
 * Fetches the latest signed price from Stork's REST API (GET /v1/prices/latest?assets=BTCUSD, header
 * "Authorization: Basic <STORK_API_KEY>"), and encodes it as abi.encode(TemporalNumericValueInput[]) with the same
 * field mapping as Stork's own pusher (github.com/Stork-Oracle/stork-external, apps/chain_pusher/pkg/evm/interactor.go,
 * getUpdatePayload). The key is a server-side secret: never send it to a browser or a log.
 */
import { encodeAbiParameters, keccak256, toHex } from 'viem';

export const STORK_REST = 'https://rest.jp.stork-oracle.network';
export const STORK_ARC = '0xacC0a0cF13571d30B4b8637996F5D6D774d4fd62';

const INPUT = [{
  type: 'tuple[]',
  components: [
    { name: 'temporalNumericValue', type: 'tuple', components: [{ name: 'timestampNs', type: 'uint64' }, { name: 'quantizedValue', type: 'int192' }] },
    { name: 'id', type: 'bytes32' },
    { name: 'publisherMerkleRoot', type: 'bytes32' },
    { name: 'valueComputeAlgHash', type: 'bytes32' },
    { name: 'r', type: 'bytes32' },
    { name: 's', type: 'bytes32' },
    { name: 'v', type: 'uint8' },
  ],
}];

const b32 = (h) => {
  const s = String(h).replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{1,64}$/.test(s)) throw new Error(`not a 32-byte hex value: ${h}`);
  return `0x${s.padStart(64, '0')}`;
};

/** One AggregatedSignedPrice (Stork REST `data[asset]`) -> StorkStructs.TemporalNumericValueInput */
export function toInput(asset, agg) {
  const sp = agg?.stork_signed_price;
  if (!sp) throw new Error(`no stork_signed_price for ${asset}`);
  const sig = sp.timestamped_signature.signature;
  const id = b32(sp.encoded_asset_id);
  if (id.toLowerCase() !== keccak256(toHex(asset)).toLowerCase()) throw new Error(`encoded_asset_id does not match keccak256("${asset}")`);
  return {
    temporalNumericValue: { timestampNs: BigInt(sp.timestamped_signature.timestamp), quantizedValue: BigInt(sp.price) },
    id,
    publisherMerkleRoot: b32(sp.publisher_merkle_root),
    valueComputeAlgHash: b32(sp.calculation_alg.checksum),
    r: b32(sig.r),
    s: b32(sig.s),
    v: Number.parseInt(String(sig.v).replace(/^0x/, ''), 16),
  };
}

export const encodeUpdate = (input) => encodeAbiParameters(INPUT, [[input]]);

/** @returns {{ input, data: `0x${string}`, timestampNs: bigint, price: bigint }} */
export async function fetchStorkUpdate(asset, { apiKey, baseUrl = STORK_REST, fetchImpl = fetch } = {}) {
  if (!apiKey) throw new Error('STORK_API_KEY is not set');
  const r = await fetchImpl(`${baseUrl}/v1/prices/latest?assets=${encodeURIComponent(asset)}`, { headers: { Authorization: `Basic ${apiKey}` } });
  if (!r.ok) throw new Error(`Stork REST ${r.status}`);
  const j = await r.json();
  const input = toInput(asset, j?.data?.[asset]);
  return { input, data: encodeUpdate(input), timestampNs: input.temporalNumericValue.timestampNs, price: input.temporalNumericValue.quantizedValue };
}
