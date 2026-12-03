import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import type { CatalogProduct } from '../src/models/catalog_model';
import { createCatalogRepository } from '../src/repo/catalog_repository';
import { createCatalogService } from '../src/service/catalog_service';
import { noOrders, noPopular } from './support/popularStubs';

const product: CatalogProduct = {
  id: 'product-123',
  name: 'Desk Lamp',
  category: 'Home',
  description: 'A compact desk lamp.',
  price: 24.99,
  stock: 8,
  outOfStock: false,
  image: Buffer.from('89504e470d0a1a0a', 'hex'),
  createdAt: new Date('2026-10-22T10:00:00Z'),
};

const expectedSelect = {
  id: true,
  name: true,
  category: true,
  description: true,
  price: true,
  stock: true,
  outOfStock: true,
  image: true,
  createdAt: true,
};

test('repository selects catalogue fields and orders products by name', async () => {
  const findMany = mock.fn(async () => [product]);
  const repository = createCatalogRepository({
    order_products: noOrders,
    product: { findMany, findUnique: async () => null },
  });

  assert.deepEqual(await repository.findAll(), [product]);
  assert.equal(findMany.mock.callCount(), 1);
  assert.deepEqual(findMany.mock.calls[0]?.arguments, [
    { select: expectedSelect, orderBy: { name: 'asc' } },
  ]);
});

test('repository selects a product using its ID', async () => {
  const findUnique = mock.fn(async () => product);
  const repository = createCatalogRepository({
    order_products: noOrders,
    product: { findMany: async () => [], findUnique },
  });

  assert.equal(await repository.findById(product.id), product);
  assert.equal(findUnique.mock.callCount(), 1);
  assert.deepEqual(findUnique.mock.calls[0]?.arguments, [
    { select: expectedSelect, where: { id: product.id } },
  ]);
});

test('repository preserves empty lists and missing products', async () => {
  const repository = createCatalogRepository({
    order_products: noOrders,
    product: {
      findMany: async () => [],
      findUnique: async () => null,
    },
  });

  assert.deepEqual(await repository.findAll(), []);
  assert.equal(await repository.findById('missing'), null);
});

test('repository aggregates units sold by product in the database', async () => {
  const groupBy = mock.fn(async () => [
    { product_id: 'product-123', _sum: { amount: 7 } },
    { product_id: 'product-456', _sum: { amount: null } },
  ]);
  const repository = createCatalogRepository({
    order_products: { groupBy },
    product: {
      findMany: async () => [],
      findUnique: async () => null,
    },
  });

  assert.deepEqual(
    [...(await repository.findUnitsSold())],
    [
      ['product-123', 7],
      ['product-456', 0],
    ],
  );
  assert.deepEqual(groupBy.mock.calls[0]?.arguments, [
    {
      by: ['product_id'],
      where: {
        order: { order_status: { notIn: ['AWAITING_PAYMENT', 'CANCELLED'] } },
      },
      _sum: { amount: true },
      orderBy: { product_id: 'asc' },
    },
  ]);
});

test('repository propagates database failures from both queries', async () => {
  const failure = new Error('Database unavailable');
  const fail = async () => {
    throw failure;
  };
  const repository = createCatalogRepository({
    order_products: noOrders,
    product: { findMany: fail, findUnique: fail },
  });

  await assert.rejects(repository.findAll(), (error) => error === failure);
  await assert.rejects(
    repository.findById(product.id),
    (error) => error === failure,
  );
});

for (const [mimeType, image] of [
  ['image/png', product.image],
  ['image/jpeg', Buffer.from('ffd8ffe000104a4649460001', 'hex')],
  ['image/webp', Buffer.from('524946460c0000005745425056503820', 'hex')],
  ['image/svg+xml', Buffer.from('  <svg xmlns="http://www.w3.org/2000/svg"/>')],
] as const) {
  test(`service serializes ${mimeType} images for lists and individual products`, async () => {
    const storedProduct = { ...product, image };
    const findById = mock.fn(async (_id: string) => storedProduct);
    const service = createCatalogService({
      ...noPopular,
      findAll: async () => [storedProduct],
      findById,
    });
    const expected = {
      ...storedProduct,
      image: `data:${mimeType};base64,${Buffer.from(image).toString('base64')}`,
    };

    assert.deepEqual((await service.getAll()).products, [expected]);
    assert.deepEqual(await service.getById(product.id), expected);
    assert.deepEqual(findById.mock.calls[0]?.arguments, [product.id]);
    assert.equal(storedProduct.image, image);
  });
}

test('service preserves empty lists and missing products', async () => {
  const service = createCatalogService({
    ...noPopular,
    findAll: async () => [],
    findById: async () => null,
  });

  assert.deepEqual((await service.getAll()).products, []);
  assert.equal(await service.getById('missing'), null);
});

test('service rejects unsupported images for both operations', async () => {
  const invalidProduct = { ...product, image: Buffer.from('not an image') };
  const service = createCatalogService({
    ...noPopular,
    findAll: async () => [invalidProduct],
    findById: async () => invalidProduct,
  });
  const expected = /Product image must contain PNG, JPEG, WebP or SVG data\./;

  await assert.rejects(service.getAll(), expected);
  await assert.rejects(service.getById(product.id), expected);
});

for (const [name, image] of [
  ['empty data', Buffer.alloc(0)],
  ['truncated JPEG signature', Buffer.from('ffd8', 'hex')],
  ['truncated WebP header', Buffer.from('RIFF0000WEB')],
  ['non-WebP RIFF data', Buffer.from('RIFF0000WAVE')],
  ['WebP marker without RIFF', Buffer.from('NOPE0000WEBP')],
] as const) {
  test(`service rejects ${name} for lists and individual products`, async () => {
    const invalidProduct = { ...product, image };
    const service = createCatalogService({
      ...noPopular,
      findAll: async () => [invalidProduct],
      findById: async () => invalidProduct,
    });
    const expected = /Product image must contain PNG, JPEG, WebP or SVG data\./;

    await assert.rejects(service.getAll(), expected);
    await assert.rejects(service.getById(product.id), expected);
  });
}

test('service propagates repository failures from both operations', async () => {
  const failure = new Error('Repository unavailable');
  const fail = async () => {
    throw failure;
  };
  const service = createCatalogService({
    ...noPopular,
    findAll: fail,
    findById: fail,
  });

  await assert.rejects(service.getAll(), (error) => error === failure);
  await assert.rejects(
    service.getById(product.id),
    (error) => error === failure,
  );
});
