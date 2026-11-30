import { defineAgent } from "eve";

// Optional model-backed authoring assistant. Separate from the scripted console workers.
export default defineAgent({ model: "openai/gpt-6-luna-fast" });
