const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const count = await prisma.crmClientRecordV2.count();
  console.log(`Count of CrmClientRecordV2: ${count}`);
  const sample = await prisma.crmClientRecordV2.findFirst();
  console.log('Sample record:', sample);
}

main()
  .catch(e => console.error(e))
  .finally(async () => await prisma.$disconnect());
