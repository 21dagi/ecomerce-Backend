import { Injectable } from '@nestjs/common';
import { StaffSearchRepository } from './staff-search.repository.js';

/** Finds orders, products and customers at once for the admin search box. */
@Injectable()
export class StaffSearchService {
  constructor(private readonly data: StaffSearchRepository) {}

  async find(text: string, permissions: ReadonlySet<string>) {
    const [orders, products, customers] = await Promise.all([
      permissions.has('orders.read') ? this.data.orders(text) : [],
      permissions.has('products.read') ? this.data.products(text) : [],
      permissions.has('customers.read') ? this.data.customers(text) : [],
    ]);
    return {
      orders,
      products: products.map((row) => ({ ...row, image: row.image ?? '' })),
      customers: customers.map((row) => ({
        ...row,
        phone: row.phone ?? '',
        email: row.email ?? '',
      })),
    };
  }
}
