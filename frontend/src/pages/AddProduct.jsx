import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../api/axios';
import ImageUpload from '../components/ImageUpload';
import './Seller.css';

function AddProduct() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState({ name: '', price: '', description: '', category: '', stock: '', image: '' });
  const [error, setError] = useState('');
  const [imageUploading, setImageUploading] = useState(false);

  const addProductMutation = useMutation({
    mutationFn: async (data) => (await api.post('/products', data)).data,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['seller-products'] });
      await queryClient.invalidateQueries({ queryKey: ['products'] });
      navigate('/seller/dashboard');
    },
    onError: (err) => {
      const message = err.response?.data?.error || (err.response ? 'Could not add product. Check the details and try again.' : 'Network error. Please check your connection and try again.');
      setError(message);
    }
  });

  const handleChange = (e) => setFormData((current) => ({ ...current, [e.target.name]: e.target.value }));

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (!formData.name.trim() || !formData.price || !formData.description.trim() || !formData.category || formData.stock === '') {
      setError('Please complete all required fields.');
      return;
    }
    if (!Number.isFinite(Number(formData.price)) || Number(formData.price) < 0 || !Number.isInteger(Number(formData.stock)) || Number(formData.stock) < 0) {
      setError('Enter a valid non-negative price and whole-number stock quantity.');
      return;
    }
    addProductMutation.mutate({ ...formData, name: formData.name.trim(), price: Number(formData.price), stock: Number(formData.stock) });
  };

  const busy = addProductMutation.isPending || imageUploading;

  return (
    <main className="seller-form-page">
      <div className="seller-form-heading">
        <div><span className="seller-form-eyebrow">SELLER WORKSPACE</span><h1>Add New Product</h1><p>Enter the product details below to publish a new listing.</p></div>
        <button type="button" className="btn btn-secondary" onClick={() => navigate('/seller/dashboard')}>← Back to dashboard</button>
      </div>
      <section className="form-container seller-product-form-card">
        {error && <div className="error-message" role="alert">{error}</div>}
        <form onSubmit={handleSubmit}>
          <div className="seller-form-section-title"><h2>Product information</h2><p>Fields marked * are required.</p></div>
          <div className="form-group"><label htmlFor="name">Product name *</label><input id="name" name="name" value={formData.name} onChange={handleChange} maxLength={120} placeholder="e.g. Wireless headphones" required /></div>
          <div className="form-row">
            <div className="form-group"><label htmlFor="price">Price (₹) *</label><input id="price" name="price" type="number" min="0" step="0.01" value={formData.price} onChange={handleChange} placeholder="0.00" required /></div>
            <div className="form-group"><label htmlFor="stock">Available stock *</label><input id="stock" name="stock" type="number" min="0" step="1" value={formData.stock} onChange={handleChange} placeholder="0" required /></div>
          </div>
          <div className="form-group"><label htmlFor="category">Category *</label><select id="category" name="category" value={formData.category} onChange={handleChange} required><option value="">Select a category</option><option value="Electronics">Electronics</option><option value="Fashion">Fashion</option><option value="Home">Home &amp; Garden</option><option value="Sports">Sports</option><option value="Books">Books</option><option value="Other">Other</option></select></div>
          <div className="form-group"><label htmlFor="description">Description *</label><textarea id="description" name="description" value={formData.description} onChange={handleChange} rows={4} maxLength={2000} placeholder="Describe the product, its features and condition…" required /></div>
          <div className="form-group"><label>Product image</label><ImageUpload onImageUpload={(image) => setFormData((current) => ({ ...current, image }))} onUploadStart={() => setImageUploading(true)} onUploadEnd={() => setImageUploading(false)} /></div>
          <div className="seller-form-footer"><span>{imageUploading ? 'Please wait while the image uploads.' : 'You can add a product image now or leave it blank.'}</span><div className="form-actions"><button type="button" className="btn btn-secondary" onClick={() => navigate('/seller/dashboard')} disabled={busy}>Cancel</button><button type="submit" className="btn btn-primary" disabled={busy}>{imageUploading ? 'Uploading image…' : addProductMutation.isPending ? 'Publishing…' : 'Add Product'}</button></div></div>
        </form>
      </section>
    </main>
  );
}

export default AddProduct;
