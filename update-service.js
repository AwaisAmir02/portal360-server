const fs = require('fs');
const path = './src/modules/crm-v2/crm-v2.service.ts';
let content = fs.readFileSync(path, 'utf8');

const oldMap = `    const entityTypeMap: Record<EntityTypeInput, 'COMPANY' | 'INDIVIDUAL' | 'TRUST'> = {
      [EntityTypeInput.Company]: 'COMPANY',
      [EntityTypeInput.Individual]: 'INDIVIDUAL',
      [EntityTypeInput.Trust]: 'TRUST',
    };`;

const newMap = `    const entityTypeMap: Record<EntityTypeInput, any> = {
      [EntityTypeInput.Company]: 'COMPANY',
      [EntityTypeInput.Individual]: 'INDIVIDUAL',
      [EntityTypeInput.SoleTrader]: 'SOLE_TRADER',
      [EntityTypeInput.Partnership]: 'PARTNERSHIP',
      [EntityTypeInput.Trust]: 'TRUST',
      [EntityTypeInput.SuperannuationFund]: 'SUPERANNUATION_FUND',
      [EntityTypeInput.Association]: 'ASSOCIATION',
      [EntityTypeInput.GovernmentEntity]: 'GOVERNMENT_ENTITY',
      [EntityTypeInput.JointVenture]: 'JOINT_VENTURE',
    };`;

content = content.split(oldMap).join(newMap);

fs.writeFileSync(path, content);
console.log('Service Updated successfully');
