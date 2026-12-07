import express from "express";
import multer from "multer";
import pkg from "multer-storage-cloudinary";
import cloudinary, { isCloudinaryConfigured } from "../config/cloudinary.new.js";
import authMiddleware from "../middleware/auth.js";

const { CloudinaryStorage } = pkg;
const router = express.Router();

const storage = new CloudinaryStorage({
  cloudinary,
  params: {
    folder: "ecommerce-products",
    allowed_formats: ["jpg", "jpeg", "png", "webp"],
    resource_type: "image",
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) => {
    const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (!allowedTypes.includes(file.mimetype)) {
      return callback(new Error("Only JPEG, PNG, WebP or GIF images are allowed."));
    }
    callback(null, true);
  },
});

router.post("/", authMiddleware, (req, res) => {
  if (req.userRole !== "seller") {
    return res.status(403).json({ error: "Only sellers can upload product images." });
  }
  if (!isCloudinaryConfigured()) {
    return res.status(503).json({ error: "Image storage is not configured. Please contact the administrator." });
  }

  upload.single("image")(req, res, (error) => {
    if (error) {
      const tooLarge = error.code === "LIMIT_FILE_SIZE";
      return res.status(tooLarge ? 413 : 400).json({
        error: tooLarge ? "Image must be smaller than 10MB." : (error.message || "Image upload failed."),
      });
    }
    if (!req.file?.path) {
      return res.status(400).json({ error: "No image was received. Please choose an image and try again." });
    }
    return res.json({ success: true, imagePath: req.file.path });
  });
});

export default router;
