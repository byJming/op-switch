import type { Model } from "./models";

const openAI = { provider: "openai", apis: ["chat-completions", "responses"] };
const claude = {
  provider: "anthropic",
  apis: ["messages", "chat-completions"],
  context: 1000000,
  output: 128000,
};
const gemini = {
  provider: "google",
  apis: ["generate-content", "chat-completions", "interactions"],
  context: 1048576,
  output: 65536,
};
const compatible = ["chat-completions", "responses", "messages"];
const qwen = { provider: "alibaba", apis: compatible, context: 1000000 };
const deepseek = {
  provider: "deepseek",
  apis: compatible,
  context: 1048576,
  output: 393216,
  efforts: ["low", "high", "max"],
};
const glm = {
  provider: "zhipuai",
  apis: compatible,
  context: 1000000,
  output: 131072,
};
const kimi = { provider: "moonshotai", apis: compatible };
const minimax = { provider: "minimax", apis: compatible };

const standardEfforts = ["low", "medium", "high"];
const extendedEfforts = [...standardEfforts, "xhigh", "max"];
const gpt5Efforts = ["none", ...standardEfforts, "xhigh"];
const gpt6Limits = { context: 1050000, input: 922000, output: 128000 };
const gpt5Limits = { context: 400000, input: 272000, output: 128000 };

// Common chat models from models.dev's V2 catalog; live metadata takes precedence.
export const featured: Model[] = [
  {
    ...openAI,
    ...gpt6Limits,
    id: "gpt-6.2-sol",
    name: "GPT-6.2 Sol",
    efforts: extendedEfforts,
  },
  {
    ...openAI,
    ...gpt6Limits,
    id: "gpt-6.1-sol",
    name: "GPT-6.1 Sol",
    efforts: extendedEfforts,
  },
  {
    ...openAI,
    ...gpt6Limits,
    id: "gpt-6.2-astra",
    name: "GPT-6.2 Astra",
    efforts: extendedEfforts,
  },
  {
    ...openAI,
    ...gpt6Limits,
    id: "gpt-6-luna",
    name: "GPT-6 Luna",
    efforts: ["none", ...extendedEfforts],
  },
  {
    ...openAI,
    ...gpt6Limits,
    id: "gpt-5.6-sol",
    name: "GPT-5.6 Sol",
    efforts: ["none", ...extendedEfforts],
  },
  {
    ...openAI,
    ...gpt6Limits,
    id: "gpt-5.6-terra",
    name: "GPT-5.6 Terra",
    efforts: ["none", ...extendedEfforts],
  },
  {
    ...openAI,
    ...gpt6Limits,
    id: "gpt-5.5",
    name: "GPT-5.5",
    efforts: gpt5Efforts,
  },
  {
    ...openAI,
    ...gpt6Limits,
    id: "gpt-5.4",
    name: "GPT-5.4",
    efforts: gpt5Efforts,
  },
  {
    ...openAI,
    ...gpt5Limits,
    id: "gpt-5.4-mini",
    name: "GPT-5.4 mini",
    efforts: gpt5Efforts,
  },
  {
    ...openAI,
    ...gpt5Limits,
    id: "gpt-5.4-nano",
    name: "GPT-5.4 nano",
    efforts: gpt5Efforts,
  },
  {
    ...openAI,
    ...gpt5Limits,
    id: "gpt-5.3-codex",
    name: "GPT-5.3 Codex",
    efforts: gpt5Efforts,
    apis: ["responses"],
  },
  {
    ...openAI,
    ...gpt5Limits,
    id: "gpt-5.2",
    name: "GPT-5.2",
    efforts: gpt5Efforts,
  },
  {
    ...openAI,
    ...gpt5Limits,
    id: "gpt-5-mini",
    name: "GPT-5 Mini",
    efforts: ["minimal", ...standardEfforts],
  },
  {
    ...openAI,
    id: "gpt-4.1",
    name: "GPT-4.1",
    context: 1047576,
    output: 32768,
  },
  { ...openAI, id: "gpt-4o", name: "GPT-4o", context: 128000, output: 16384 },

  {
    ...claude,
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    efforts: extendedEfforts,
  },
  {
    ...claude,
    id: "claude-opus-5-5",
    name: "Claude Opus 5.5",
    efforts: extendedEfforts,
  },
  {
    ...claude,
    id: "claude-haiku-5-5",
    name: "Claude Haiku 5.5",
    efforts: extendedEfforts,
  },
  {
    ...claude,
    id: "claude-sonnet-5",
    name: "Claude Sonnet 5",
    efforts: extendedEfforts,
  },
  {
    ...claude,
    id: "claude-opus-4-8",
    name: "Claude Opus 4.8",
    efforts: extendedEfforts,
  },
  {
    ...claude,
    id: "claude-sonnet-4-6",
    name: "Claude Sonnet 4.6",
    efforts: [...standardEfforts, "max"],
  },
  {
    ...claude,
    id: "claude-haiku-4-5",
    name: "Claude Haiku 4.5 (latest)",
    context: 200000,
    output: 64000,
  },

  {
    ...gemini,
    id: "gemini-3.1-pro-preview",
    name: "Gemini 3.1 Pro Preview",
    efforts: standardEfforts,
  },
  {
    ...gemini,
    id: "gemini-3-flash-preview",
    name: "Gemini 3 Flash Preview",
    efforts: ["minimal", ...standardEfforts],
  },
  {
    ...gemini,
    id: "gemini-3.8-flash",
    name: "Gemini 3.8 Flash",
    efforts: standardEfforts,
  },
  {
    ...gemini,
    id: "gemini-4-neon",
    name: "Gemini 4 Neon",
    efforts: [...standardEfforts, "xhigh"],
  },
  {
    ...gemini,
    id: "gemini-4-carbon",
    name: "Gemini 4 Carbon",
    output: 32768,
    efforts: standardEfforts,
  },
  { ...gemini, id: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },

  { ...deepseek, id: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
  { ...deepseek, id: "deepseek-v4-flash", name: "DeepSeek V4 Flash" },
  { ...deepseek, id: "deepseek-flash", name: "DeepSeek V4.1 Flash 1017" },
  // Keep the model ID previously offered by OP Switch for compatible gateways.
  {
    ...deepseek,
    id: "deepseek-v4.1-flash",
    name: "DeepSeek V4.1 Flash",
    context: 1000000,
    output: 384000,
  },

  {
    ...qwen,
    id: "qwen4-max",
    name: "Qwen4 Max",
    output: 262144,
    efforts: ["none", "low", "high", "xhigh"],
  },
  {
    ...qwen,
    id: "qwen3.8-max",
    name: "Qwen3.8 Max",
    output: 131072,
    efforts: ["low", "medium", "xhigh"],
  },
  {
    ...qwen,
    id: "qwen3.8-flash",
    name: "Qwen3.8 Flash",
    output: 131072,
    efforts: ["low", "medium", "xhigh"],
  },
  { ...qwen, id: "qwen3.7-plus", name: "Qwen3.7 Plus", output: 131072 },
  {
    ...qwen,
    id: "qwen3-coder-flash",
    name: "Qwen3 Coder Flash",
    output: 65536,
  },
  { ...qwen, id: "qwen3.6-plus", name: "Qwen3.6 Plus", output: 65536 },

  { ...glm, id: "glm-5.4", name: "GLM-5.4", efforts: ["low", "high", "max"] },
  { ...glm, id: "glm-5.3", name: "GLM-5.3", efforts: ["low", "high", "max"] },
  {
    ...glm,
    id: "glm-5.3-flash",
    name: "GLM-5.3-Flash",
    efforts: ["low", "high", "max"],
  },
  { ...glm, id: "glm-5.2", name: "GLM-5.2", efforts: ["high", "max"] },

  {
    ...kimi,
    id: "kimi-k3.1-pro",
    name: "Kimi K3.1 Pro",
    context: 1048576,
    output: 1048576,
    efforts: ["low", "high", "max"],
  },
  {
    ...kimi,
    id: "kimi-k3",
    name: "Kimi K3",
    context: 1048576,
    output: 1048576,
    efforts: ["low", "high", "max"],
  },
  {
    ...kimi,
    id: "kimi-k2.7-code",
    name: "Kimi K2.7 Code",
    context: 262144,
    output: 262144,
  },

  {
    ...minimax,
    id: "MiniMax-M3.1-Flash",
    name: "MiniMax-M3.1-Flash",
    context: 1000000,
    output: 524288,
    efforts: extendedEfforts,
  },
  {
    ...minimax,
    id: "MiniMax-M3",
    name: "MiniMax-M3",
    context: 1000000,
    output: 524288,
  },
  {
    ...minimax,
    id: "MiniMax-M2.7",
    name: "MiniMax-M2.7",
    context: 204800,
    output: 131072,
  },

  {
    provider: "mistral",
    id: "mistral-large-4",
    name: "Mistral Large 4",
    context: 1048576,
    output: 262144,
    efforts: standardEfforts,
    apis: ["chat-completions"],
  },
  {
    provider: "xai",
    id: "grok-4.7",
    name: "Grok 4.7",
    context: 500000,
    output: 500000,
    efforts: [...standardEfforts, "xhigh"],
    apis: ["chat-completions", "responses"],
  },
];
