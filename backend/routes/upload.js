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

function uploadToCloudinary(buffer) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(result);
    };

    const timeout = setTimeout(() => {
      const error = new Error("Cloudinary did not finish processing the image within 45 seconds.");
      stream.destroy(error);
      finish(error);
    }, 45000);

    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "ecommerce-products",
        resource_type: "image",
        allowed_formats: ["jpg", "jpeg", "png", "webp", "gif"],
      },
      (error, result) => finish(error, result)
    );

    stream.on("error", (error) => finish(error));
    stream.end(buffer);
  });
}

router.post("/", authMiddleware, (req, res) => {
  if (req.userRole !== "seller") {
    return res.status(403).json({ error: "Only sellers can upload product images." });
  }
  if (!isCloudinaryConfigured()) {
    return res.status(503).json({ error: "Image storage is not configured. Please contact the administrator." });
  }

  upload.single("image")(req, res, async (parseError) => {
    if (parseError) {
      const tooLarge = parseError.code === "LIMIT_FILE_SIZE";
      return res.status(tooLarge ? 413 : 400).json({
        error: tooLarge ? "Image must be smaller than 10MB." : (parseError.message || "Image upload failed."),
      });
    }
    if (!req.file?.buffer) {
      return res.status(400).json({ error: "No image was received. Please choose an image and try again." });
    }

    try {
      const result = await uploadToCloudinary(req.file.buffer);
      if (!result?.secure_url) {
        return res.status(502).json({ error: "Cloudinary did not return a secure image URL. Please try again." });
      }
      return res.json({ success: true, imagePath: result.secure_url });
    } catch (error) {
      console.error("Cloudinary product image upload failed:", error?.message || error);
      const timedOut = /did not finish processing/i.test(error?.message || "");
      return res.status(timedOut ? 504 : 502).json({
        error: timedOut
          ? "Image storage timed out. Please try again with a smaller image."
          : "Image storage could not complete the upload. Please try again.",
      });
    }
  });
});

export default router;
