import { createCipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptEvent, signBotRequest, verifyEventSignature } from "@/lib/lark/client";
import { mapSquareStatus, verifySquareSignature } from "@/lib/square";

describe("Square webhook signature", () => {
  const key = "test-signature-key";
  const url = "https://book.example.com/api/webhooks/square";
  const body = JSON.stringify({ type: "payment.updated", event_id: "evt_1" });
  const sign = (u: string, b: string) => createHmac("sha256", key).update(u + b).digest("base64");

  it("accepts a correctly signed body", () => {
    expect(verifySquareSignature(body, sign(url, body), key, url)).toBe(true);
  });

  it("rejects a tampered body, a different URL, and a missing header", () => {
    expect(verifySquareSignature(body + " ", sign(url, body), key, url)).toBe(false);
    expect(verifySquareSignature(body, sign(url + "/", body), key, url)).toBe(false);
    expect(verifySquareSignature(body, null, key, url)).toBe(false);
    expect(verifySquareSignature(body, "", key, url)).toBe(false);
  });

  it("treats only COMPLETED as paid", () => {
    expect(mapSquareStatus("COMPLETED")).toBe("completed");
    expect(mapSquareStatus("APPROVED")).toBe("pending");
    expect(mapSquareStatus("FAILED")).toBe("failed");
    expect(mapSquareStatus("CANCELED")).toBe("cancelled");
  });
});

describe("Lark", () => {
  const encryptKey = "lark-encrypt-key";

  it("verifies event signatures", () => {
    const raw = '{"encrypt":"abc"}';
    const signature = createHash("sha256").update("1700000000" + "nonce" + encryptKey + raw).digest("hex");
    const headers = { timestamp: "1700000000", nonce: "nonce", signature };
    expect(verifyEventSignature(raw, headers, encryptKey)).toBe(true);
    expect(verifyEventSignature(raw + "x", headers, encryptKey)).toBe(false);
    expect(verifyEventSignature(raw, { ...headers, signature: null }, encryptKey)).toBe(false);
  });

  it("decrypts AES-256-CBC event payloads", () => {
    const plain = JSON.stringify({ type: "url_verification", challenge: "c-123" });
    const iv = randomBytes(16);
    const cipher = createCipheriv("aes-256-cbc", createHash("sha256").update(encryptKey).digest(), iv);
    const encrypted = Buffer.concat([iv, cipher.update(plain, "utf8"), cipher.final()]).toString("base64");
    expect(decryptEvent(encrypted, encryptKey)).toBe(plain);
  });

  it("signs custom bot requests as HMAC keyed by timestamp and secret", () => {
    const expected = createHmac("sha256", "1700000000\nshh").update("").digest("base64");
    expect(signBotRequest(1700000000, "shh")).toBe(expected);
  });
});
