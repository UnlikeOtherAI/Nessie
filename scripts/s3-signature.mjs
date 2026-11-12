// Signs one request to an S3 address (AWS Signature Version 4).
//
// The downloads bucket is Cloudflare R2, whose S3 address is what a key
// limited to one bucket can speak to; Cloudflare's own API needs a permission
// over every bucket in the account. Publishing needs two requests, GET and
// PUT, so this is the signature and nothing else.

import { createHash, createHmac } from 'node:crypto';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

/**
 * The headers to send: the ones given, the two the signature dates and
 * describes the body with, and `Authorization`. The body is not hashed unless
 * its hash is passed: the connection is TLS, and an installer of a hundred
 * megabytes need not be read twice.
 */
export function signS3Request({
  method, host, path, headers = {}, accessKeyId, secretAccessKey, region, now, payloadHash = 'UNSIGNED-PAYLOAD',
}) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = stamp.slice(0, 8);
  const sent = { ...headers, 'x-amz-content-sha256': payloadHash, 'x-amz-date': stamp };
  const signed = Object.fromEntries(Object.entries({ ...sent, host })
    .map(([name, value]) => [name.toLowerCase(), String(value).trim().replace(/\s+/g, ' ')]));
  const names = Object.keys(signed).sort();
  const request = [method, path, '', ...names.map((name) => `${name}:${signed[name]}`), '', names.join(';'), payloadHash];
  const scope = `${day}/${region}/s3/aws4_request`;
  const key = [region, 's3', 'aws4_request'].reduce(hmac, hmac(`AWS4${secretAccessKey}`, day));
  const signature = createHmac('sha256', key)
    .update(['AWS4-HMAC-SHA256', stamp, scope, sha256(request.join('\n'))].join('\n'))
    .digest('hex');
  return {
    ...sent,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
}
