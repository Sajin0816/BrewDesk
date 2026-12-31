/**
 * Idempotent seeder for the initial BrewDesk demo cafe:
 * "The Daily Grind", Kota, Rajasthan, India.
 * Uses real multi-tenant tables, real hashed owner account, and 5 unique table QR codes.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { APP_BRANDING, type CafeBranding } from '../../shared/branding';
import { getDatabase, now, withTxn } from '../db';
import { recordPlatformAudit } from './super-admin';
import { newToken } from './table-qr';

export const DAILY_GRIND_SLUG = 'the-daily-grind';
export const DAILY_GRIND_OWNER_EMAIL = 'owner@dailygrind.in';

const DEMO_BRANDING: CafeBranding = {
  logo_url: '',
  cover_image_url: '',
  primary_color: '#6F4E37',
  secondary_color: '#3E2723',
  accent_color: '#C68B59',
  background_color: '#FFFDF9',
  text_color: '#2C1B12',
  welcome_message: 'Welcome to',
  show_powered_by_brewdesk: true,
};

const DEMO_MENU: {
  category: string;
  description: string;
  items: { name: string; price: number; description: string }[];
}[] = [
  {
    category: 'Coffee',
    description: 'Freshly roasted single-origin & house espresso blends',
    items: [
      { name: 'Espresso', price: 120, description: 'Rich double-shot espresso with velvety crema.' },
      { name: 'Cappuccino', price: 160, description: 'Espresso balanced with steamed milk and thick microfoam.' },
      { name: 'Cafe Latte', price: 170, description: 'Smooth espresso poured over silky steamed milk.' },
      { name: 'Cold Coffee', price: 180, description: 'Chilled house-brewed coffee blended creamy over ice.' },
      { name: 'Mocha', price: 190, description: 'Espresso, rich dark cocoa, and steamed milk.' },
    ],
  },
  {
    category: 'Tea & Refreshments',
    description: 'Aromatic teas and cooling house-made coolers',
    items: [
      { name: 'Masala Chai', price: 90, description: 'Traditional spiced Indian chai brewed with cardamom and ginger.' },
      { name: 'Green Tea', price: 110, description: 'Light, antioxidant-rich whole leaf green tea.' },
      { name: 'Fresh Lemon Soda', price: 100, description: 'Sparkling fresh-pressed lime cooler with a hint of mint.' },
      { name: 'Iced Tea', price: 140, description: 'Chilled peach-infused black tea served over ice.' },
    ],
  },
  {
    category: 'Snacks',
    description: 'Warm cafe bites made fresh to order',
    items: [
      { name: 'Classic Veg Sandwich', price: 150, description: 'Toasted multigrain sandwich with crisp veggies and herb chutney.' },
      { name: 'Cheese Garlic Bread', price: 160, description: 'Warm baguette slices topped with garlic butter and melted mozzarella.' },
      { name: 'French Fries', price: 130, description: 'Golden crispy fries lightly tossed with sea salt.' },
      { name: 'Paneer Wrap', price: 190, description: 'Spiced grilled paneer, peppers, and mint mayo in a soft wrap.' },
    ],
  },
  {
    category: 'Desserts',
    description: 'Handcrafted sweet treats to pair with your brew',
    items: [
      { name: 'Chocolate Brownie', price: 140, description: 'Fudgy dark chocolate walnut brownie served warm.' },
      { name: 'Chocolate Lava Cake', price: 170, description: 'Warm chocolate cake with a molten dark cocoa center.' },
      { name: 'Cheesecake', price: 190, description: 'Creamy baked New York style cheesecake on a biscuit crust.' },
    ],
  },
];

export async function seedDailyGrindDemoCafe(options: {
  actorId?: string | null;
  ownerPassword?: string;
} = {}) {
  const db = getDatabase();
  const existing = db
    .prepare('SELECT id, slug, name, status FROM cafes WHERE slug = ?')
    .get(DAILY_GRIND_SLUG) as { id: string; slug: string; name: string; status: string } | undefined;

  if (existing) {
    const tables = db
      .prepare(
        `SELECT t.id, t.number, q.token
         FROM tables t
         JOIN table_qr_codes q ON q.table_id = t.id
         WHERE t.cafe_id = ? AND t.is_active = 1
         ORDER BY t.number`,
      )
      .all(existing.id) as { id: string; number: string; token: string }[];
    return {
      created: false,
      cafe: existing,
      owner_email: DAILY_GRIND_OWNER_EMAIL,
      initial_password: null as string | null,
      tables,
    };
  }

  const rawPassword =
    options.ownerPassword && options.ownerPassword.length >= 6
      ? options.ownerPassword
      : randomBytes(9).toString('base64url');
  const passwordHash = await bcrypt.hash(rawPassword, 10);

  const cafeId = randomUUID();
  const ts = now();

  const tablesCreated: { id: string; number: string; token: string }[] = [];

  withTxn(() => {
    db.prepare(
      `INSERT INTO cafes (
         id, slug, name, description, location, address, currency, status, branding_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'INR', 'active', ?, ?, ?)`,
    ).run(
      cafeId,
      DAILY_GRIND_SLUG,
      'The Daily Grind',
      'A modern neighbourhood cafe serving freshly brewed coffee, refreshing beverages, delicious snacks, and desserts.',
      'Kota, Rajasthan, India',
      'Kota, Rajasthan, India',
      JSON.stringify(DEMO_BRANDING),
      ts,
      ts,
    );

    db.prepare(
      `INSERT INTO users (id, name, email, password, role, is_active, cafe_id, is_super_admin, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'owner', 1, ?, 0, ?, ?)`,
    ).run(randomUUID(), 'The Daily Grind Owner', DAILY_GRIND_OWNER_EMAIL, passwordHash, cafeId, ts, ts);

    db.prepare(
      `INSERT INTO onboarding_payments (
         id, cafe_id, amount, currency, status, reference_id, notes, paid_at, recorded_by, created_at, updated_at
       ) VALUES (?, ?, ?, 'INR', 'paid', 'DEMO-ONBOARD-001', 'Initial BrewDesk onboarding fee', ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      cafeId,
      APP_BRANDING.onboardingFeeInr,
      ts,
      options.actorId ?? null,
      ts,
      ts,
    );

    let catSort = 1;
    for (const group of DEMO_MENU) {
      const catId = randomUUID();
      db.prepare(
        `INSERT INTO categories (id, name, description, sort_order, is_active, cafe_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
      ).run(catId, group.category, group.description, catSort++, cafeId, ts, ts);

      let itemSort = 1;
      for (const item of group.items) {
        db.prepare(
          `INSERT INTO products (
             id, category_id, name, description, price, is_active, track_inventory, stock_quantity, sort_order, cafe_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 1, 0, 0, ?, ?, ?, ?)`,
        ).run(
          randomUUID(),
          catId,
          item.name,
          item.description,
          item.price,
          itemSort++,
          cafeId,
          ts,
          ts,
        );
      }
    }

    for (let i = 1; i <= 5; i++) {
      const tableId = randomUUID();
      const label = `Table ${String(i).padStart(2, '0')}`;
      const token = newToken();
      db.prepare(
        `INSERT INTO tables (id, number, capacity, floor, status, is_active, cafe_id)
         VALUES (?, ?, 4, 'Main', 'available', 1, ?)`,
      ).run(tableId, label, cafeId);
      db.prepare(
        `INSERT INTO table_qr_codes (id, kind, table_id, token, enabled, created_at, cafe_id)
         VALUES (?, 'table', ?, ?, 1, ?, ?)`,
      ).run(randomUUID(), tableId, token, ts, cafeId);
      tablesCreated.push({ id: tableId, number: label, token });
    }

    recordPlatformAudit(options.actorId ?? null, 'demo_cafe.seeded', cafeId, {
      slug: DAILY_GRIND_SLUG,
      tables: 5,
      categories: 4,
      items: 16,
    });
  });

  return {
    created: true,
    cafe: { id: cafeId, slug: DAILY_GRIND_SLUG, name: 'The Daily Grind', status: 'active' },
    owner_email: DAILY_GRIND_OWNER_EMAIL,
    initial_password: rawPassword,
    tables: tablesCreated,
  };
}
