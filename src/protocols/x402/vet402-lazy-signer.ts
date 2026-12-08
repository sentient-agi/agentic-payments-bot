import type { PayerAccount } from "@vet402/sdk";
import type { Hex } from "viem";
import { retrieveAndDecrypt } from "../../kms/aws-kms";
import { privateKeyToAccount } from "viem/accounts";
import { getAddress } from "viem";

export type LazySignerOptions = {
  walletKeyAlias: string;
  /** config wallets.<alias>.payer_public_address (the public address paired with the KMS key) */
  payerPublicAddress: string;
};

export function createLazyPayerAccount(opts: LazySignerOptions): PayerAccount {
  const configured = getAddress(opts.payerPublicAddress);

  return {
    get address(): string {
      return configured;
    },
    signTypedData: async (typedData) => {
      const pk = (await retrieveAndDecrypt(opts.walletKeyAlias)) as Hex;
      const account = privateKeyToAccount(pk);
      if (getAddress(account.address) !== configured) {
        throw new Error(
          `wallet alias ${opts.walletKeyAlias}: KMS key address ${account.address} does not match config payer_public_address ${configured}`,
        );
      }
      return account.signTypedData({
        domain: typedData.domain as Parameters<typeof account.signTypedData>[0]["domain"],
        types: typedData.types as Parameters<typeof account.signTypedData>[0]["types"],
        primaryType: typedData.primaryType as Parameters<typeof account.signTypedData>[0]["primaryType"],
        message: typedData.message as Parameters<typeof account.signTypedData>[0]["message"],
      });
    },
  };
}
