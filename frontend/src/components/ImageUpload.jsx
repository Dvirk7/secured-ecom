import { useEffect, useRef, useState } from 'react';
import api from '../api/axios';
import { getImageUrl } from '../utils/imageHelper';
import './ImageUpload.css';

export default function ImageUpload({ onImageUpload, onUploadStart, onUploadEnd, initialImage = '' }) {
  const [preview, setPreview] = useState(initialImage || '');
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);

  useEffect(() => {
    setPreview(initialImage || '');
  }, [initialImage]);

  const handleFile = async (file) => {
    if (!file) return;
    setError('');

    const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      setError('Choose a JPEG, PNG, GIF or WebP image.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Image must be smaller than 10MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => setPreview(String(reader.result || ''));
    reader.onerror = () => setError('Could not preview this image. Please try another file.');
    reader.readAsDataURL(file);

    setUploading(true);
    onUploadStart?.();
    try {
      const body = new FormData();
      body.append('image', file);
      // Do not set Content-Type manually: the browser must add the multipart boundary.
      const response = await api.post('/upload', body, { timeout: 90000 });
      const imagePath = response.data?.imagePath;
      if (!response.data?.success || !imagePath) {
        throw new Error(response.data?.message || 'The server did not return an image URL.');
      }
      setPreview(imagePath);
      onImageUpload?.(imagePath);
    } catch (err) {
      console.error('Image upload failed:', err);
      setError(err.response?.data?.error || err.response?.data?.message || err.message || 'Image upload failed. Please try again.');
      setPreview(initialImage || '');
    } finally {
      setUploading(false);
      onUploadEnd?.();
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (uploading) return;
    setDragActive(e.type === 'dragenter' || e.type === 'dragover');
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (!uploading && e.dataTransfer.files?.[0]) handleFile(e.dataTransfer.files[0]);
  };

  return (
    <div className="image-upload-container">
      <button
        type="button"
        className={`upload-area ${dragActive ? 'drag-active' : ''} ${uploading ? 'uploading' : ''}`}
        onDragEnter={handleDrag}
        onDragLeave={handleDrag}
        onDragOver={handleDrag}
        onDrop={handleDrop}
        onClick={() => !uploading && fileInputRef.current?.click()}
        disabled={uploading}
        aria-label="Choose a product image"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/gif,image/webp"
          onChange={(e) => handleFile(e.target.files?.[0])}
          hidden
        />
        {preview ? (
          <span className="preview-container">
            <img
              src={preview.startsWith('data:') ? preview : getImageUrl(preview)}
              alt="Product preview"
              className="preview-image"
            />
            <span className="preview-overlay">Click or drop to change image</span>
          </span>
        ) : (
          <span className="upload-placeholder">
            <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <strong>{uploading ? 'Uploading image…' : 'Choose a product image'}</strong>
            <small>Drag and drop, or browse · JPEG, PNG, GIF, WebP · Max 10MB</small>
          </span>
        )}
        {uploading && <span className="upload-progress">Uploading securely…</span>}
      </button>
      {error && <p className="upload-error" role="alert">{error}</p>}
      {preview && !uploading && !error && <p className="upload-success">Image ready</p>}
    </div>
  );
}
