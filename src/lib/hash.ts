import { keccak256, toUtf8Bytes } from "ethers";
import { canonical } from "../../supabase/functions/_shared/canonical";

export { canonical };

export const hashText = (text: string) => keccak256(toUtf8Bytes(text));
export const hashObject = (value: unknown) => hashText(canonical(value));
