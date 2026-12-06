// database.js - ระบบเชื่อมต่อฐานข้อมูล MySQL และนำเข้าไฟล์ khamoo.sql
require('dotenv').config();
const mysql = require('mysql2/promise');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SQL_FILE_PATH = path.join(__dirname, 'khamoo.sql');

// ฟังก์ชันเข้ารหัสรหัสผ่าน (คงรูปแบบเดิมเพื่อให้เข้ากันได้กับรหัสผ่านใน khamoo.sql)
function hashPassword(password) {
  return crypto.createHash('sha256').update(password + '_khamoo_pastel_secret').digest('hex');
}

// แปลงค่า Environment Variables เป็น Config สำหรับ MySQL
function buildDbConfig() {
  const dbUrl = process.env.MYSQL_URL || process.env.DATABASE_URL;

  let host = process.env.MYSQL_HOST || process.env.DB_HOST || '127.0.0.1';
  let port = Number(process.env.MYSQL_PORT || process.env.DB_PORT || 3306);
  let user = process.env.MYSQL_USER || process.env.DB_USER || 'root';
  let password = process.env.MYSQL_PASSWORD ?? process.env.DB_PASSWORD ?? '';
  let database = process.env.MYSQL_DATABASE || process.env.DB_NAME || 'khamoo';
  let sslModeFromUrl = '';

  if (dbUrl) {
    const parsed = new URL(dbUrl);
    host = parsed.hostname || host;
    port = parsed.port ? Number(parsed.port) : port;
    user = parsed.username ? decodeURIComponent(parsed.username) : user;
    password = parsed.password ? decodeURIComponent(parsed.password) : password;
    const urlDb = parsed.pathname.replace(/^\//, '');
    if (urlDb) database = urlDb;

    sslModeFromUrl = (
      parsed.searchParams.get('ssl-mode') ||
      parsed.searchParams.get('sslmode') ||
      parsed.searchParams.get('ssl') ||
      ''
    ).toLowerCase();
  }

  // กำหนดค่า SSL สำหรับ Cloud MySQL (เช่น Aiven, TiDB Cloud, Clever Cloud)
  let ssl;
  const sslEnv = (process.env.MYSQL_SSL || process.env.DB_SSL || '').toLowerCase();
  const isKnownCloudTlsHost =
    host.endsWith('.aivencloud.com') ||
    host.endsWith('.tidbcloud.com') ||
    host.endsWith('.psdb.cloud');

  const urlRequiresSsl =
    sslModeFromUrl === 'required' ||
    sslModeFromUrl === 'verify_ca' ||
    sslModeFromUrl === 'verify_identity' ||
    sslModeFromUrl === 'true' ||
    sslModeFromUrl === '1';

  const shouldUseSsl =
    sslEnv !== 'false' &&
    (sslEnv === 'true' || urlRequiresSsl || isKnownCloudTlsHost || Boolean(process.env.MYSQL_CA_CERT || process.env.MYSQL_CA_PATH));

  if (shouldUseSsl) {
    if (process.env.MYSQL_CA_CERT) {
      ssl = {
        ca: process.env.MYSQL_CA_CERT.replace(/\\n/g, '\n'),
        rejectUnauthorized: true
      };
    } else if (process.env.MYSQL_CA_PATH) {
      ssl = {
        ca: fs.readFileSync(process.env.MYSQL_CA_PATH, 'utf8'),
        rejectUnauthorized: true
      };
    } else if (host.endsWith('.tidbcloud.com')) {
      ssl = {
        minVersion: 'TLSv1.2',
        rejectUnauthorized: process.env.MYSQL_SSL_REJECT_UNAUTHORIZED !== 'false'
      };
    } else {
      ssl = {
        rejectUnauthorized: process.env.MYSQL_SSL_REJECT_UNAUTHORIZED === 'true'
      };
    }
  }

  const connectionLimit = Math.max(5, Number(process.env.MYSQL_CONNECTION_LIMIT || 30));

  return {
    host,
    port,
    user,
    password,
    database,
    ssl,
    charset: 'utf8mb4',
    decimalNumbers: true,
    waitForConnections: true,
    connectionLimit,
    queueLimit: 0,
    connectTimeout: 10000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000
  };
}

const dbConfig = buildDbConfig();
const pool = mysql.createPool(dbConfig);

// สร้างฐานข้อมูลอัตโนมัติ (สำหรับเครื่อง Local เช่น XAMPP ถ้ายังไม่ได้สร้างฐานข้อมูล)
async function ensureDatabaseExists() {
  const { database, ...serverConfig } = dbConfig;
  const conn = await mysql.createConnection({
    host: serverConfig.host,
    port: serverConfig.port,
    user: serverConfig.user,
    password: serverConfig.password,
    ssl: serverConfig.ssl,
    charset: 'utf8mb4'
  });

  try {
    const safeDbName = database.replace(/`/g, '``');
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${safeDbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await conn.end();
  }
}

// รันไฟล์ khamoo.sql เพื่อสร้างตารางและนำเข้าข้อมูลเริ่มต้น
async function runSqlFile(sqlPath = SQL_FILE_PATH) {
  if (!fs.existsSync(sqlPath)) {
    throw new Error(`ไม่พบไฟล์ SQL ที่: ${sqlPath}`);
  }

  const sqlContent = fs.readFileSync(sqlPath, 'utf8');
  const conn = await mysql.createConnection({
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    database: dbConfig.database,
    ssl: dbConfig.ssl,
    charset: 'utf8mb4',
    multipleStatements: true
  });

  try {
    await conn.query(sqlContent);
  } finally {
    await conn.end();
  }
}

// ตรวจสอบการเชื่อมต่อและนำเข้า khamoo.sql อัตโนมัติถ้าฐานข้อมูลยังว่างอยู่
async function initDatabase(options = {}) {
  const forceImport = Boolean(options.forceImport);
  const autoInit = process.env.AUTO_INIT_DB !== 'false';

  try {
    await pool.query('SELECT 1');
  } catch (err) {
    if (err.code === 'ER_BAD_DB_ERROR') {
      console.log(`ℹ️  ยังไม่พบฐานข้อมูล "${dbConfig.database}" กำลังลองสร้างอัตโนมัติ...`);
      await ensureDatabaseExists();
    } else {
      throw err;
    }
  }

  if (forceImport) {
    console.log(`📥 กำลังนำเข้าข้อมูลจากไฟล์ ${path.basename(SQL_FILE_PATH)} เข้าสู่ฐานข้อมูล "${dbConfig.database}"...`);
    await runSqlFile(SQL_FILE_PATH);
    console.log('✅ นำเข้าไฟล์ khamoo.sql เรียบร้อยแล้ว');
    return;
  }

  if (!autoInit) return;

  const [tables] = await pool.query("SHOW TABLES LIKE 'staff'");
  if (tables.length === 0) {
    console.log(`📥 ยังไม่มีตารางใน "${dbConfig.database}" — กำลังนำเข้าโครงสร้างและข้อมูลจาก khamoo.sql...`);
    await runSqlFile(SQL_FILE_PATH);
    console.log('✅ สร้างตารางและลงข้อมูลจาก khamoo.sql สำเร็จ');
  }
}

// ถ้ารันไฟล์นี้โดยตรงด้วย --import จะนำเข้า khamoo.sql ทันที
if (require.main === module && process.argv.includes('--import')) {
  initDatabase({ forceImport: true })
    .then(() => pool.end())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('❌ นำเข้าไฟล์ khamoo.sql ไม่สำเร็จ:', err.message);
      process.exit(1);
    });
}

module.exports = {
  pool,
  dbConfig,
  initDatabase,
  runSqlFile,
  hashPassword,
  SQL_FILE_PATH
};
