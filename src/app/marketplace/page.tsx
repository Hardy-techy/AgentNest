import { Marketplace } from "@/components/marketplace";
import { RainbowWalletProvider } from "@/components/rainbow-wallet-provider";
export default function Page() {
  return (
    <RainbowWalletProvider>
      <Marketplace />
    </RainbowWalletProvider>
  );
}
