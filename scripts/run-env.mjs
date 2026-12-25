import { spawn } from "node:child_process";

const [nodeEnv, cmd, ...args] = process.argv.slice(2);
if (!nodeEnv || !cmd) {
  console.error("Usage: node scripts/run-env.mjs <NODE_ENV> <command> [...args]");
  process.exit(1);
}

const child = spawn(cmd, args, {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, NODE_ENV: nodeEnv },
});

child.on("exit", (code) => process.exit(code ?? 1));
