import { getAddress } from "viem";
import { retrieveAndDecrypt } from "../../kms/aws-kms";
import { createLazyPayerAccount } from "./vet402-lazy-signer";

jest.mock("../../kms/aws-kms", () => ({
  retrieveAndDecrypt: jest.fn(),
}));

// Public Hardhat/Anvil account 0. Local signTypedData only. Never broadcast.
const HARDHAT_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const HARDHAT_ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

const typedData = {
  domain: { name: "Test", version: "1", chainId: 1 },
  types: {
    Mail: [{ name: "contents", type: "string" }],
  },
  primaryType: "Mail",
  message: { contents: "hello" },
};

describe("createLazyPayerAccount", () => {
  beforeEach(() => {
    (retrieveAndDecrypt as jest.Mock).mockReset();
  });

  test("address from yaml before KMS; decrypt only on sign", async () => {
    (retrieveAndDecrypt as jest.Mock).mockResolvedValue(HARDHAT_KEY);
    const account = createLazyPayerAccount({
      walletKeyAlias: "default_wallet",
      payerPublicAddress: HARDHAT_ADDRESS,
    });

    expect(account.address).toBe(getAddress(HARDHAT_ADDRESS));
    expect(retrieveAndDecrypt).not.toHaveBeenCalled();

    const sig = await account.signTypedData(typedData);
    expect(typeof sig).toBe("string");
    expect(sig.startsWith("0x")).toBe(true);
    expect(retrieveAndDecrypt).toHaveBeenCalledTimes(1);
    expect(retrieveAndDecrypt).toHaveBeenCalledWith("default_wallet");
  });

  test("throws when KMS address mismatches yaml", async () => {
    (retrieveAndDecrypt as jest.Mock).mockResolvedValue(HARDHAT_KEY);
    const account = createLazyPayerAccount({
      walletKeyAlias: "default_wallet",
      payerPublicAddress: "0x0000000000000000000000000000000000000001",
    });

    expect(account.address).toBe(getAddress("0x0000000000000000000000000000000000000001"));
    await expect(account.signTypedData(typedData)).rejects.toThrow(
      /does not match config payer_public_address/,
    );
    expect(retrieveAndDecrypt).toHaveBeenCalledTimes(1);
  });
});
