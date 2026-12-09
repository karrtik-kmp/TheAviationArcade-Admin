// A throwaway self-signed X.509 certificate for a test key, so the session-cookie key loader can be tested with
// Google's real format (kid -> PEM certificate) and no network. DER by hand: nothing here is a real credential.
import { createSign } from "node:crypto";

const len = (n) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
const tlv = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag, ...len(body.length)]), body]);
};
const seq = (...p) => tlv(0x30, ...p);
const sha256WithRsa = seq(tlv(0x06, Buffer.from("2a864886f70d01010b", "hex")), tlv(0x05));
const name = seq(tlv(0x31, seq(tlv(0x06, Buffer.from("550403", "hex")), tlv(0x0c, Buffer.from("test")))));
const utc = (s) => tlv(0x17, Buffer.from(s));

/** PEM certificate wrapping `publicKey` (a KeyObject), signed by `privateKey` (a KeyObject). */
export function selfSignedCertificate(publicKey, privateKey) {
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, Buffer.from([1])),
    sha256WithRsa,
    name,
    seq(utc("250101000000Z"), utc("350101000000Z")),
    name,
    publicKey.export({ type: "spki", format: "der" }),
  );
  const signature = createSign("sha256").update(tbs).sign(privateKey);
  const der = seq(tbs, sha256WithRsa, tlv(0x03, Buffer.from([0]), signature));
  return `-----BEGIN CERTIFICATE-----\n${der.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`;
}
