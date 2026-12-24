import {
  createWallet,
  generateWalletFromMnemonic,
  getAddressFromPrivateKey,
  getBalance,
  getTransaction,
  transfer,
} from '../src';
import { keyFromSeed } from '../src/common/helpers/nanoHelper';

// Test vectors from https://docs.nano.org/integration-guides/key-management/
// (BIP39 seed of the 24-word mnemonic with passphrase "some password").
const DOCS_SEED =
  '0dc285fde768f7ff29b66ce7252d56ed92fe003b605907f7a4f683c3dc8586d34a914d3c71fc099bb38ee4a59e5b081a3497b7a323e90cc68f67b5837690310c';
const DOCS_KEYS = [
  {
    privateKey: '3be4fc2ef3f3b7374e6fc4fb6e7bb153f8a2998b3b3dab50853eabe128024143',
    publicKey: '5b65b0e8173ee0802c2c3e6c9080d1a16b06de1176c938a924f58670904e82c4',
    address: 'nano_1pu7p5n3ghq1i1p4rhmek41f5add1uh34xpb94nkbxe8g4a6x1p69emk8y1d',
  },
  {
    privateKey: 'ce7e429e683d652446261c17a96da9ed1897aea96c8046f2b8036f6b05cb1a83',
    publicKey: 'd9f7762e9cd4e7ed632481308cdb8f54abf0241332c0a8641f61e92e2fb03c12',
    address: 'nano_3phqgrqbso99xojkb1bijmfryo7dy1k38ep1o3k3yrhb7rqu1h1k47yu78gz',
  },
  {
    privateKey: '1257df74609b9c6461a3f4e7fd6e3278f2ddcf2562694f2c3aa0515af4f09e38',
    publicKey: 'a46da51986e25a14d82e32d765dcee69b9eeccd4405411430d91ddb61b717566',
    address: 'nano_3b5fnnerfrkt4me4wepqeqggwtfsxu8fai4n473iu6gxprfq4xd8pk9gh1dg',
  },
];

// Genesis account and its open block, both public and permanent.
const GENESIS = 'nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr3';
const GENESIS_OPEN =
  '991CF190094C00F0B68E2E5F75F6BEE95A2E0BD93CEAA4A6734DB9F19B728948';

describe('MultichainCryptoWallet Nano tests', () => {
  it('derives the documented keys and addresses for m/44\'/165\'/i\'', () => {
    DOCS_KEYS.forEach((expected, index) => {
      expect(keyFromSeed(DOCS_SEED, `m/44'/165'/${index}'`)).toEqual(expected);
    });
  });

  it('rejects a derivation path outside m/44\'/165\'/i\'', () => {
    expect(() => keyFromSeed(DOCS_SEED, "m/44'/501'/0'/0'")).toThrow();
  });

  it('getAddressFromPrivateKey', () => {
    DOCS_KEYS.forEach(({ privateKey, address }) => {
      expect(getAddressFromPrivateKey({ privateKey, network: 'nano' })).toEqual({
        address,
      });
    });
    expect(() =>
      getAddressFromPrivateKey({ privateKey: 'abc', network: 'nano' })
    ).toThrow();
  });

  it('createWallet', () => {
    const wallet = createWallet({ network: 'nano' });
    expect(wallet.mnemonic.split(' ')).toHaveLength(24);
    expect(wallet.address).toMatch(/^nano_[13][13-9a-km-uw-z]{59}$/);
    expect(
      getAddressFromPrivateKey({ privateKey: wallet.privateKey, network: 'nano' })
        .address
    ).toBe(wallet.address);
  });

  it('generateWalletFromMnemonic is deterministic and follows the path index', () => {
    const mnemonic =
      'edge defense waste choose enrich upon flee junk siren film clown finish luggage leader kid quick brick print evidence swap drill paddle truly occur';
    const first = generateWalletFromMnemonic({ mnemonic, network: 'nano' });
    const again = generateWalletFromMnemonic({
      mnemonic,
      derivationPath: "m/44'/165'/0'",
      network: 'nano',
    });
    const second = generateWalletFromMnemonic({
      mnemonic,
      derivationPath: "m/44'/165'/1'",
      network: 'nano',
    });
    expect(again.address).toBe(first.address);
    expect(second.address).not.toBe(first.address);
    expect(() =>
      generateWalletFromMnemonic({ mnemonic: 'not a mnemonic', network: 'nano' })
    ).toThrow();
  });

  it('getBalance rejects an address with a bad checksum', async () => {
    await expect(
      getBalance({ address: GENESIS.slice(0, -1) + '1', network: 'nano' })
    ).rejects.toThrow('checksum');
  });

  it('getBalance XNO', async () => {
    const data = await getBalance({ address: GENESIS, network: 'nano' });
    expect(data.balance).toMatch(/^\d+(\.\d+)?$/);
    expect(data.receivable).toMatch(/^\d+(\.\d+)?$/);
  });

  it('getTransaction', async () => {
    const data = await getTransaction({ hash: GENESIS_OPEN, network: 'nano' });
    expect(data.hash).toBe(GENESIS_OPEN);
    expect(data.block_account).toBe(GENESIS);
  });

  it('transfer is not supported yet', async () => {
    await expect(
      transfer({
        recipientAddress: GENESIS,
        amount: 1,
        network: 'nano',
        privateKey: DOCS_KEYS[0].privateKey,
      })
    ).rejects.toThrow('not supported');
  });
});
