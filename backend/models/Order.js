import mongoose from "mongoose";

const Order_Schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  items: [{
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
    quantity: { type: Number, required: true, min: 1 },
    price: { type: Number, required: true, min: 0 }
  }],
  subtotal: { type: Number, min: 0 },
  shippingFee: { type: Number, min: 0 },
  totalPrice: { type: Number, required: true, min: 0 },
  paymentMethod: { type: String, default: "Cash on Delivery" },
  status: { 
    type: String, 
    enum: ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'],
    default: "pending" 
  },
  shippingAddress: { type: String, required: true },
  deliveredAt: { type: Date }
}, { timestamps: true });

Order_Schema.index({ user: 1 });
Order_Schema.index({ status: 1 });
Order_Schema.index({ user: 1, createdAt: -1 });
Order_Schema.index({ status: 1, createdAt: -1 });
Order_Schema.index({ 'items.product': 1, createdAt: -1 });

const Order = mongoose.model("Order", Order_Schema);
export default Order;