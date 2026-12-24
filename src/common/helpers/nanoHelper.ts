import axios from 'axios';
import * as bip39 from 'bip39';
import { derivePath } from 'ed25519-hd-key';
import { ed25519 } from '@noble/curves/ed25519';
import { twistedEdwards } from '@noble/curves/abstract/edwards';
import { blake2b } from '@noble/hashes/blake2b';
import {
  BalancePayload,
  CreateWalletPayload,
  GenerateWalletFromMnemonicPayload,
  GetAddressFromPrivateKeyPayload,
  GetTransactionPayload,
  IResponse,
  TransferPayload,
} from '../utils/types';
import { successResponse, toHex, fromHex } from '../utils';

/**
 * Nano (XNO) support.
 *
 * Nano signs with ed25519 but hashes with blake2b-512 instead of SHA-512, so a
 * standard ed25519 keypair gives a different (wrong) public key. Keys follow
 * the BIP39 + SLIP-0010 scheme used by Ledger and most Nano wallets: the path
 * is m/44'/165'/<index>', hardened only.
 * https://docs.nano.org/integration-guides/key-management/
 */

const DEFAULT_RPC_URL = 'https://node.somenano.com/proxy';
const DEFAULT_PATH = "m/44'/165'/0'";
const XNO_DECIMALS = 30; // 1 XNO = 10^30 raw
const ALPHABET = '13456789abcdefghijkmnopqrstuwxyz';
const ADDRESS_RE = /^(nano|xrb)_[13][13456789abcdefghijkmnopqrstuwxyz]{59}$/;

const nanoCurve = twistedEdwards({
  ...ed25519.CURVE,
  hash: (msg: Uint8Array | string) => blake2b(msg, { dkLen: 64 }),
});

const encodeBase32 = (bytes: Uint8Array): string => {
  // Left-pad to a multiple of 5 bits (4 zero bits for a 32-byte key), as Nano does.
  let bits = (5 - ((bytes.length * 8) % 5)) % 5;
  let value = 0;
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1; // keep only the bits not yet emitted
  }
  return out;
};

const publicKeyToAddress = (publicKey: Uint8Array): string => {
  const checksum = blake2b(publicKey, { dkLen: 5 }).reverse();
  return `nano_${encodeBase32(publicKey)}${encodeBase32(checksum)}`;
};

const decodeAddress = (address: string): Uint8Array => {
  if (!ADDRESS_RE.test(address)) throw new Error('Invalid Nano address');
  const chars = address.slice(address.indexOf('_') + 1);
  // 60 chars * 5 bits = 300 bits = 4 padding bits + 256-bit key + 40-bit checksum
  let bits = '';
  for (const c of chars) bits += ALPHABET.indexOf(c).toString(2).padStart(5, '0');
  bits = bits.slice(4);
  const bytes = new Uint8Array(37);
  for (let i = 0; i < 37; i++) bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  const publicKey = bytes.slice(0, 32);
  const checksum = blake2b(publicKey, { dkLen: 5 }).reverse();
  if (toHex(checksum) !== toHex(bytes.slice(32))) {
    throw new Error('Invalid Nano address checksum');
  }
  return publicKey;
};

export const keyFromSeed = (seedHex: string, path: string) => {
  if (!/^m\/44'\/165'\/\d+'$/.test(path)) {
    throw new Error("Nano derivation path must look like m/44'/165'/<index>'");
  }
  const privateKey = new Uint8Array(derivePath(path, seedHex).key);
  const publicKey = nanoCurve.getPublicKey(privateKey);
  return {
    address: publicKeyToAddress(publicKey),
    publicKey: toHex(publicKey),
    privateKey: toHex(privateKey),
  };
};

const rawToXno = (raw: string): string => {
  const digits = raw.replace(/^0+/, '') || '0';
  const padded = digits.padStart(XNO_DECIMALS + 1, '0');
  const whole = padded.slice(0, padded.length - XNO_DECIMALS);
  const fraction = padded.slice(-XNO_DECIMALS).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
};

const rpc = async (rpcUrl: string | undefined, body: Record<string, any>) => {
  const { data } = await axios.post(rpcUrl || DEFAULT_RPC_URL, body, {
    headers: { 'Content-Type': 'application/json' },
  });
  return data;
};

const createWallet = ({ derivationPath }: CreateWalletPayload): IResponse => {
  const mnemonic = bip39.generateMnemonic(256);
  const seed = bip39.mnemonicToSeedSync(mnemonic).toString('hex');
  return successResponse({
    ...keyFromSeed(seed, derivationPath || DEFAULT_PATH),
    mnemonic,
  });
};

const generateWalletFromMnemonic = ({
  mnemonic,
  derivationPath,
}: GenerateWalletFromMnemonicPayload): IResponse => {
  if (!bip39.validateMnemonic(mnemonic)) throw new Error('Invalid mnemonic');
  const seed = bip39.mnemonicToSeedSync(mnemonic).toString('hex');
  return successResponse({
    ...keyFromSeed(seed, derivationPath || DEFAULT_PATH),
    mnemonic,
  });
};

const getAddressFromPrivateKey = ({
  privateKey,
}: GetAddressFromPrivateKeyPayload): IResponse => {
  const key = privateKey.replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error('Nano private key must be 64 hex characters');
  }
  return successResponse({
    address: publicKeyToAddress(nanoCurve.getPublicKey(fromHex(key))),
  });
};

/**
 * Balance of an account, in XNO. A valid address the network has never seen
 * has no account yet: its balance is 0. `receivable` is what has been sent to
 * the account but not yet received (pocketed) by its owner.
 */
const getBalance = async (args: BalancePayload): Promise<IResponse> => {
  decodeAddress(args.address);
  const data = await rpc(args.rpcUrl, {
    action: 'account_balance',
    account: args.address,
  });
  if (data?.error) throw new Error(`Nano RPC error: ${data.error}`);
  return successResponse({
    balance: rawToXno(String(data.balance ?? '0')),
    receivable: rawToXno(String(data.receivable ?? data.pending ?? '0')),
  });
};

const getTransaction = async (
  args: GetTransactionPayload
): Promise<IResponse> => {
  if (!/^[0-9A-Fa-f]{64}$/.test(args.hash)) throw new Error('Invalid block hash');
  const data = await rpc(args.rpcUrl, {
    action: 'blocks_info',
    hashes: [args.hash.toUpperCase()],
    json_block: 'true',
  });
  if (data?.error) throw new Error(`Nano RPC error: ${data.error}`);
  const info = data?.blocks?.[args.hash.toUpperCase()];
  if (!info) throw new Error('Block not found');
  return successResponse({
    ...info,
    hash: args.hash.toUpperCase(),
    amountXno: info.amount !== undefined ? rawToXno(String(info.amount)) : undefined,
  });
};

const transfer = async (_args: TransferPayload): Promise<IResponse> => {
  throw new Error('transfer is not supported for nano yet');
};

export default {
  createWallet,
  generateWalletFromMnemonic,
  getAddressFromPrivateKey,
  getBalance,
  transfer,
  getTransaction,
};
