import { timingSafeEqual } from "node:crypto";

// Workers provide crypto.subtle.timingSafeEqual. Node's Web Crypto does not,
// so the password-gate tests use the Node equivalent with the same contract.
if (typeof crypto.subtle.timingSafeEqual !== "function") {
  crypto.subtle.timingSafeEqual = (left, right) => {
    const toBuffer = (value) => {
      if (Buffer.isBuffer(value)) return value;
      if (value instanceof ArrayBuffer) return Buffer.from(value);
      return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    };
    return timingSafeEqual(toBuffer(left), toBuffer(right));
  };
}
