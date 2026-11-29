import { randomUUID } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import type { RequestWithId } from "../middleware/request-context.js";
import { uploadLimit } from "../middleware/rate-limit.js";

const router = Router();

const BUCKET = process.env.NEON_OBJECT_STORAGE_BUCKET ?? "uploads";
const ENDPOINT = process.env.AWS_ENDPOINT_URL_S3 ?? "";

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!MIME_EXTENSIONS[file.mimetype]) {
      callback(new Error("Only JPEG, PNG, WebP or GIF images are supported."));
      return;
    }
    callback(null, true);
  },
});

router.use(requireAuth);

// POST /api/uploads/image – upload an avatar or trip cover to Neon Object Storage
router.post(
  "/image",
  uploadLimit,
  (req, res, next) => {
    upload.single("file")(req, res, (error) => {
      if (error) {
        res.status(400).json({
          error:
            error instanceof multer.MulterError &&
            error.code === "LIMIT_FILE_SIZE"
              ? "Image must be 5MB or smaller."
              : error.message,
        });
        return;
      }
      next();
    });
  },
  async (req: AuthRequest & RequestWithId, res) => {
    try {
      if (!ENDPOINT) {
        res.status(503).json({
          error: "Object storage is not configured on this server.",
        });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: "Choose an image to upload." });
        return;
      }

      const extension = MIME_EXTENSIONS[req.file.mimetype];
      const key = `images/${req.user!.id}/${Date.now()}-${randomUUID()}.${extension}`;

      const s3 = new S3Client({ forcePathStyle: true });
      await s3.send(
        new PutObjectCommand({
          Bucket: BUCKET,
          Key: key,
          Body: req.file.buffer,
          ContentType: req.file.mimetype,
          CacheControl: "public, max-age=31536000, immutable",
        }),
      );

      const url = `${ENDPOINT.replace(/\/$/, "")}/${BUCKET}/${key}`;
      res.status(201).json({
        url,
        key,
        size: req.file.size,
        contentType: req.file.mimetype,
      });
    } catch (error) {
      console.error(
        JSON.stringify({
          level: "error",
          requestId: req.requestId,
          message: "Object storage upload failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      res.status(502).json({ error: "Could not upload the image." });
    }
  },
);

export default router;
