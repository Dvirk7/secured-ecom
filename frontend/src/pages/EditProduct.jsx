import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../api/axios';
import ImageUpload from '../components/ImageUpload';
import './Seller.css';

function EditProduct() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState({ name: '', price: '', description: '', category: '', stock: '', image: '' });
  const [error, setError] = useState('');
  const [imageUploading, setImageUploading] = useState(false);

  const { data: product, isLoading, isError } = useQuery({
    queryKey: ['product', id],
    queryFn: async () => (await api.get(`/products/${id}`)).data,
  });

  useEffect(() => {
    if (product) setFormData({
      name: product.name || '', price: product.price ?? '', description: product.description || '',
      category: product.category || '', stock: product.stock ?? '', image: product.image || ''
    });
  }, [product]);

  const refreshProductLists = async () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['seller-products'] }),
    queryClient.invalidateQueries({ queryKey: ['products'] }),
    queryClient.invalidateQueries({ queryKey: ['product', id] }),
  ]);

  const updateProductMutation = useMutation({
    mutationFn: async (data) => (await api.put(`/products/${id}`, data)).data,
    onSuccess: async () => {
      await refreshProductLists();
      navigate('/seller/dashboard');
    },
    onError: (err) => setError(err.response?.data?.error || 'Could not update this product. Please try again.'),
  });

  const deleteProductMutation = useMutation({
    mutationFn: async () => (await api.delete(`/products/${id}`)).data,
    onSuccess: async () => {
      await refreshProductLists();
      navigate('/seller/dashboard');
    },
    onError: (err) => setError(err.response?.data?.error || 'Failed to remove product.'),
  });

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
    updateProductMutation.mutate({ ...formData, name: formData.name.trim(), price: Number(formData.price), stock: Number(formData.stock) });
  };

  const handleDelete = () => {
    if (window.confirm('Remove this product from the active catalogue? Existing order history will be preserved.')) deleteProductMutation.mutate();
  };

  const busy = updateProductMutation.isPending || deleteProductMutation.isPending || imageUploading;
  if (isLoading) return <div className="loading">Loading product…</div>;
  if (isError || !product) return <main className="seller-form-page"><div className="error-message">Product could not be loaded. It may have been removed or you may not have access.</div><button className="btn btn-secondary" onClick={() => navigate('/seller/dashboard')}>Back to dashboard</button></main>;

  return (
    <main className="seller-form-page">
      <div className="seller-form-heading">
        <div><span className="seller-form-eyebrow">SELLER WORKSPACE</span><h1>Edit Product</h1><p>Update listing details, inventory or product image.</p></div>
        <button type="button" className="btn btn-secondary" onClick={() => navigate('/seller/dashboard')}>← Back to dashboard</button>
      </div>
      <section className="form-container seller-product-form-card">
        {error && <div className="error-message" role="alert">{error}</div>}
        <form onSubmit={handleSubmit}>
          <div className="seller-form-section-title"><h2>Product information</h2><p>Fields marked * are required.</p></div>
          <div className="form-group"><label htmlFor="name">Product name *</label><input id="name" name="name" value={formData.name} onChange={(e) => setFormData((current) => ({ ...current, name: e.target.value }))} maxLength={120} required /></div>
          <div className="form-row">
            <div className="form-group"><label htmlFor="price">Price (₹) *</label><input id="price" name="price" type="number" min="0" step="0.01" value={formData.price} onChange={(e) => setFormData((current) => ({ ...current, price: e.target.value }))} required /></div>
            <div className="form-group"><label htmlFor="stock">Available stock *</label><input id="stock" name="stock" type="number" min="0" step="1" value={formData.stock} onChange={(e) => setFormData((current) => ({ ...current, stock: e.target.value }))} required /></div>
          </div>
          <div className="form-group"><label htmlFor="category">Category *</label><select id="category" name="category" value={formData.category} onChange={(e) => setFormData((current) => ({ ...current, category: e.target.value }))} required><option value="">Select a category</option><option value="Electronics">Electronics</option><option value="Fashion">Fashion</option><option value="Home">Home &amp; Garden</option><option value="Sports">Sports</option><option value="Books">Books</option><option value="Other">Other</option></select></div>
          <div className="form-group"><label htmlFor="description">Description *</label><textarea id="description" name="description" value={formData.description} onChange={(e) => setFormData((current) => ({ ...current, description: e.target.value }))} rows={4} maxLength={2000} required /></div>
          <div className="form-group"><label>Product image</label><ImageUpload initialImage={product.image || ''} onImageUpload={(image) => setFormData((current) => ({ ...current, image }))} onUploadStart={() => setImageUploading(true)} onUploadEnd={() => setImageUploading(false)} /></div>
          <div className="seller-form-footer"><span>{imageUploading ? 'Please wait while the image uploads.' : 'Changes are saved when you select Update Product.'}</span><div className="form-actions"><button type="button" className="btn btn-secondary" onClick={() => navigate('/seller/dashboard')} disabled={busy}>Cancel</button><button type="button" className="btn btn-danger" onClick={handleDelete} disabled={busy}>{deleteProductMutation.isPending ? 'Removing…' : 'Remove Product'}</button><button type="submit" className="btn btn-primary" disabled={busy}>{imageUploading ? 'Uploading image…' : updateProductMutation.isPending ? 'Saving…' : 'Save Changes'}</button></div></div>
        </form>
      </section>
    </main>
  );
}

export default EditProduct;
