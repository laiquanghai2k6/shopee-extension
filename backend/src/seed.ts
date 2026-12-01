import { db, pool } from './db';
import { products, reviews } from './schema';
async function seed() {
  const [product] = await db.insert(products).values({ shopId: '12345', itemId: '67890', name: 'Sản phẩm demo' }).onConflictDoUpdate({ target: products.itemId, set: { name: 'Sản phẩm demo' } }).returning();
  await db.insert(reviews).values({ productId: product.id, ratingId: '1000001', ratingStar: 5, comment: 'Chất lượng tốt', authorUsername: 'demo', ctime: new Date(), hasMedia: false, likeCount: 1, variation: null }).onConflictDoNothing();
  await pool.end();
}
seed().catch(e => { console.error(e); process.exitCode = 1; });
