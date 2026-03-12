import express from "express";
import multer from "multer";
import pkg from "multer-storage-cloudinary";
import cloudinary from "../config/cloudinary.new.js";
import authMiddleware from "../middleware/auth.js";

const { CloudinaryStorage } = pkg;

const router = express.Router();

const storage = new CloudinaryStorage({
  cloudinary: cloudinary,
  params: {
    folder: "ecommerce-products",
    allowed_formats: ["jpg", "png", "jpeg", "webp"],
  },
});

const upload = multer({ storage });

router.post("/", authMiddleware, upload.single("image"), (req, res) => {
  res.json({
    success: true,
    imagePath: req.file.path, // changed from 'url' to 'imagePath'
  });
});

export default router;