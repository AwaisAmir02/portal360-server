"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const fs_1 = require("fs");
const path_1 = __importDefault(require("path"));
const dotenv_1 = __importDefault(require("dotenv"));
if (process.env.NODE_ENV !== 'production') {
    const envPath = path_1.default.resolve(process.cwd(), '.env');
    const localPath = path_1.default.resolve(process.cwd(), '.env.local');
    if ((0, fs_1.existsSync)(envPath)) {
        dotenv_1.default.config({ path: envPath, override: true });
    }
    if ((0, fs_1.existsSync)(localPath)) {
        dotenv_1.default.config({ path: localPath, override: true });
    }
}
const config_1 = require("prisma/config");
function datasourceUrl() {
    const fromEnv = process.env.DATABASE_URL?.trim();
    if (fromEnv) {
        return fromEnv;
    }
    return 'postgresql://prisma_generate_placeholder:prisma_generate_placeholder@127.0.0.1:5432/prisma_generate_placeholder?schema=public';
}
exports.default = (0, config_1.defineConfig)({
    schema: 'prisma/schema.prisma',
    migrations: {
        path: 'prisma/migrations',
        seed: 'npx ts-node --compiler-options {"module":"CommonJS"} prisma/seed.ts',
    },
    datasource: {
        url: datasourceUrl(),
    },
});
//# sourceMappingURL=prisma.config.js.map