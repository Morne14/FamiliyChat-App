require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

async function main() {
  const email    = process.env.ADMIN_EMAIL    || 'admin@familychat.local';
  const password = process.env.ADMIN_PASSWORD || 'Admin123!';
  const name     = process.env.ADMIN_NAME     || 'Admin';

  const passwordHash = await bcrypt.hash(password, 12);

  const admin = await prisma.user.upsert({
    where: { email },
    update: {},
    create: { name, email, passwordHash, role: 'ADMIN', isChild: false },
  });

  console.log('✓ Admin seeded:', admin.email);
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
