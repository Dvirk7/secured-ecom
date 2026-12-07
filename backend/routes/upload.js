import express from "express";
import multer from "multer";
import cloudinary, { isCloudinaryConfigured } from "../config/cloudinary.new.js";
import authMiddleware from "../middleware/auth.js";

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) => {
    const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (!allowedTypes.includes(file.mimetype)) {
      return callback(new Error("Only JPEG, PNG, WebP or GIF images are allowed."));
    }
    callback(null, true);
  },
});

// Use Cloudinary's promise-based upload method rather than upload_stream.
// This makes the HTTP response wait for the completed Cloudinary result and
// avoids leaving the browser's upload state pending if a stream callback stalls.
async function uploadToCloudinary(file) {
  const dataUri = `data:${file.mimetype};base64,${file.buffer.toString("base64")}`;
  return cloudinary.uploader.upload(dataUri, {
    folder: "ecommerce-products",
    resource_type: "image",
    allowed_formats: ["jpg", "jpeg", "png", "webp", "gif"],
    timeout: 60000,
  });
}

router.post("/", authMiddleware, (req, res) => {
  if (req.userRole !== "seller") {
    return res.status(403).json({ success: false, error: "Only sellers can upload product images." });
  }
  if (!isCloudinaryConfigured()) {
    return res.status(503).json({ success: false, error: "Image storage is not configured. Please contact the administrator." });
  }

  upload.single("image")(req, res, async (parseError) => {
    if (parseError) {
      const tooLarge = parseError.code === "LIMIT_FILE_SIZE";
      return res.status(tooLarge ? 413 : 400).json({
        success: false,
        error: tooLarge ? "Image must be smaller than 10MB." : (parseError.message || "Image upload failed."),
      });
    }
    if (!req.file?.buffer) {
      return res.status(400).json({ success: false, error: "No image was received. Please choose an image and try again." });
    }

    try {
      const result = await uploadToCloudinary(req.file);
      const imagePath = result?.secure_url;
      if (!imagePath) {
        console.error("Cloudinary upload returned no secure_url", {
          public_id: result?.public_id,
          format: result?.format,
        });
        return res.status(502).json({ success: false, error: "Cloudinary did not return a secure image URL. Please try again." });
      }

      res.set("Cache-Control", "no-store");
      return res.status(200).json({
        success: true,
        imagePath,
        publicId: result.public_id,
      });
    } catch (error) {
      console.error("Cloudinary product image upload failed:", {
        message: error?.message,
        name: error?.name,
        http_code: error?.http_code,
      });
      const message = String(error?.message || "");
      const timedOut = /timeout|timed out/i.test(message);
      return res.status(timedOut ? 504 : 502).json({
        success: false,
        error: timedOut
          ? "Image storage timed out. The image may already exist in Cloudinary; please retry once."
          : "Image storage could not complete the upload. Please try again.",
      });
    }
  });
});

export default router;
