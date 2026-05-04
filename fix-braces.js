const fs = require('fs');
const path = './src/modules/crm-v2/crm-v2.service.ts';
let content = fs.readFileSync(path, 'utf8');

const badContent = `    return { ok: true, entity };
    async abnLookup`;

const goodContent = `    return { ok: true, entity };
  }

  async abnLookup`;

content = content.replace(badContent, goodContent);

const badContent2 = `    };
  }
}}
`;

const goodContent2 = `    };
  }
}
`;

content = content.replace(badContent2, goodContent2);

fs.writeFileSync(path, content);
console.log('Fixed braces');
