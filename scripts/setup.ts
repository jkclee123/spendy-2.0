import { existsSync, writeFileSync } from "node:fs";
import { createECDH, randomBytes } from "node:crypto";
if (!existsSync(".dev.vars")) {
  const vapid = createECDH("prime256v1");
  vapid.generateKeys();
  const privateKey = Buffer.alloc(32);
  vapid.getPrivateKey().copy(privateKey, 32 - vapid.getPrivateKey().length);
  const settings = {
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    OWNER_EMAIL: "",
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    WEB_PUSH_PUBLIC_KEY: vapid.getPublicKey().toString("base64url"),
    WEB_PUSH_PRIVATE_KEY: privateKey.toString("base64url"),
    WEB_PUSH_SUBJECT: "",
  };
  writeFileSync(
    ".dev.vars",
    Object.entries(settings)
      .map(([k, v]) => k + "=" + JSON.stringify(v))
      .join("\n") + "\n",
    { mode: 0o600, flag: "wx" }
  );
  process.stdout.write(
    "Created .dev.vars. Fill in Google credentials, owner email and a mailto: push contact. Back up the keys securely.\n"
  );
} else process.stdout.write("Existing .dev.vars preserved.\n");
