import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import api from '../api/axios';
import { getImageUrl, getPlaceholderImage } from '../utils/imageHelper';
import './Products.css';

function Products() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchTerm, setSearchTerm] = useState(searchParams.get('q') || '');
  const [debouncedSearch, setDebouncedSearch] = useState(searchParams.get('q') || '');
  const [page, setPage] = useState(1);
  const category = searchParams.get('category') || '';

  useEffect(() => {
    const urlSearch = searchParams.get('q') || '';
    setSearchTerm((current) => current === urlSearch ? current : urlSearch);
    setDebouncedSearch((current) => current === urlSearch ? current : urlSearch);
    setPage(1);
  }, [searchParams]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = searchTerm.trim();
      setDebouncedSearch(next);
      setPage(1);
      const params = new URLSearchParams(window.location.search);
      if (next) params.set('q', next); else params.delete('q');
      setSearchParams(params, { replace: true });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchTerm, setSearchParams]);

  useEffect(() => { setPage(1); }, [category]);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ['products', debouncedSearch, category, page],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(page), limit: '24' });
      if (debouncedSearch) params.set('q', debouncedSearch);
      if (category) params.set('category', category);
      if (debouncedSearch) {
        const response = await api.get(`/search?${params.toString()}`);
        return { products: response.data.products || [], totalPages: response.data.pages || 1, total: response.data.total || 0 };
      }
      const response = await api.get(`/products?${params.toString()}`);
      return { products: response.data || [], totalPages: Number(response.headers['x-total-pages'] || 1), total: Number(response.headers['x-total-count'] || 0) };
    },
    staleTime: 5000,
    gcTime: 60000,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 15000,
    refetchIntervalInBackground: false,
  });
  const products = data?.products || [];

  const handleSearch = (e) => {
    e.preventDefault();
    const next = searchTerm.trim();
    setDebouncedSearch(next);
    setPage(1);
    const params = new URLSearchParams(searchParams);
    if (next) params.set('q', next); else params.delete('q');
    setSearchParams(params, { replace: true });
  };

  const clearFilters = () => {
    setSearchTerm('');
    setDebouncedSearch('');
    setPage(1);
    setSearchParams({});
  };

  return (
    <div className="products-page">
      <div className="products-header">
        <div><div className="page-kicker">THE COLLECTION</div><h1>Explore products</h1></div>

        <form onSubmit={handleSearch} className="search-form">
          <input
            type="text"
            placeholder="Search products..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">Search</button>
        </form>

        {(searchTerm || category) && (
          <div className="active-filters">
            {searchTerm && <span>Search: "{searchTerm}"</span>}
            {category && <span>Category: {category}</span>}
            <button onClick={clearFilters} className="btn-clear">Clear All</button>
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="products-loading-grid" aria-label="Loading products">{Array.from({ length: 8 }, (_, index) => <div className="product-skeleton" key={index}><div /><span /><span /></div>)}</div>
      ) : error ? (
        <div className="error">Error loading products: {error.message}</div>
      ) : (
        <div className="products-container">
          {products.length > 0 ? (
            <div className="product-grid">
              {products.map((product) => (
                <Link
                  key={product._id}
                  to={`/product/${product._id}`}
                  className="product-card"
                >
                  <div className="product-image">
                    <img
                      src={getImageUrl(product.image) || getPlaceholderImage(200, 200)}
                      alt={product.name}
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        e.target.src = getPlaceholderImage(200, 200);
                      }}
                    />
                  </div>

                  <div className="product-info">
                    <h3>{product.name}</h3>
                    <p className="description">
                      {product.description?.substring(0, 100)}...
                    </p>
                    <p className="price">₹{product.price?.toLocaleString()}</p>
                    <p className="category">{product.category}</p>
                    <p className="stock">
                      {product.stock > 0 ? `In Stock` : 'Out of Stock'}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="no-products">
              <h2>No products found</h2>
              <p>Try adjusting your search or filters</p>
              <button onClick={clearFilters} className="btn btn-primary">
                View All Products
              </button>
            </div>
          )}
          {data?.totalPages > 1 && <div className="products-pagination"><button type="button" disabled={page <= 1 || isFetching} onClick={() => setPage((current) => Math.max(1, current - 1))}>← Previous</button><span>Page {page} of {data.totalPages} · {data.total} products</span><button type="button" disabled={page >= data.totalPages || isFetching} onClick={() => setPage((current) => Math.min(data.totalPages, current + 1))}>Next →</button></div>}
        </div>
      )}
    </div>
  );
}

export default Products;