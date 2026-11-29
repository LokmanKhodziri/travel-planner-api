import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";

const BUCKET = process.env.NEON_OBJECT_STORAGE_BUCKET ?? "uploads";
const ENDPOINT = process.env.AWS_ENDPOINT_URL_S3 ?? "";

export function storageConfigured(): boolean {
  return Boolean(ENDPOINT);
}

/** Best-effort deletion of uploaded objects. Never throws. */
export async function deleteStoredObjects(
  keys: (string | null | undefined)[],
): Promise<void> {
  const unique = [
    ...new Set(keys.filter((key): key is string => Boolean(key))),
  ];
  if (!ENDPOINT || unique.length === 0) return;

  const s3 = new S3Client({ forcePathStyle: true });
  await Promise.allSettled(
    unique.map((key) =>
      s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key })),
    ),
  );
}
