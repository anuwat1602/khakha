# 🍜 ร้านก๋วยเตี๋ยวขาหมู เชียงใหม่ (Khamoo Pastel Shop)

เว็บแอปพลิเคชันสั่งอาหารหน้าร้านและระบบจัดการออเดอร์หลังร้าน (Kitchen POS / Admin) พร้อมระบบฐานข้อมูล **MySQL** และไฟล์ **`khamoo.sql`** สำหรับ Import ลงฐานข้อมูลทั้งในเครื่อง (XAMPP / MySQL) และบน Cloud เมื่อนำขึ้น **Render**

---

## 📁 โครงสร้างโปรเจกต์

```text
D:\khamoo\
├── khamoo.sql           # ไฟล์ฐานข้อมูล MySQL (.sql) รวมโครงสร้างตารางและข้อมูลทั้งหมด
├── database.js          # เชื่อมต่อ MySQL (mysql2) และนำเข้า khamoo.sql อัตโนมัติถ้าตารางยังว่าง
├── server.js            # Node.js HTTP Server & REST API Endpoints
├── package.json         # รายการแพ็กเกจ (mysql2, dotenv) และสคริปต์รันระบบ
├── .env.example         # ตัวอย่างไฟล์ตั้งค่าการเชื่อมต่อฐานข้อมูล
├── start.bat            # ปุ่มลัดเปิดแอปสำหรับ Windows
├── README.md            # คู่มือการใช้งาน
└── public\              # ไฟล์หน้าเว็บ (index.html, admin.html, app.js, admin.js, style.css)
```

---

## 🚀 วิธีใช้งานในเครื่อง (Local) เช่น XAMPP / MySQL

1. **ติดตั้งแพ็กเกจ**
   ```bash
   npm install
   ```
2. **เปิด MySQL** (เช่น เปิด XAMPP แล้วกด Start ที่ **MySQL**)
3. **นำเข้าไฟล์ `khamoo.sql`** (เลือกวิธีใดวิธีหนึ่ง):
   - **วิธี A (ผ่าน phpMyAdmin):** สร้างฐานข้อมูลชื่อ `khamoo` (Collation: `utf8mb4_unicode_ci`) แล้วกดแท็บ **Import** -> เลือกไฟล์ `khamoo.sql` -> กด **Go**
   - **วิธี B (อัตโนมัติผ่านโค้ด):** คัดลอก `.env.example` เป็น `.env` แล้วรัน `npm run db:import` หรือ `npm start` ระบบจะสร้างฐานข้อมูล `khamoo` และนำเข้า `khamoo.sql` ให้อัตโนมัติ (ถ้าระบบสิทธิ์อนุญาต)
4. **เริ่มทำงานเซิร์ฟเวอร์**
   ```bash
   npm start
   ```
   - หน้าร้านลูกค้า: `http://localhost:3000`
   - ระบบหลังร้าน / ห้องครัว (POS): `http://localhost:3000/admin.html`

---

## ☁️ วิธีนำฐานข้อมูลและเว็บไปใช้บน Render

> **ข้อสำคัญที่ต้องรู้เกี่ยวกับ Render:**
> Render มีฐานข้อมูล Managed ให้ฟรีเฉพาะ **PostgreSQL** (ไม่มี MySQL ให้ในตัว) และไฟล์ในเครื่อง Web Service จะถูกรีเซ็ตเมื่อเซิร์ฟเวอร์รีสตาร์ท
> ดังนั้นเมื่อใช้ฐานข้อมูลเป็น **MySQL (`.sql`)** ให้ **ฝากฐานข้อมูล MySQL ไว้บน Cloud MySQL ฟรี (เช่น Aiven หรือ TiDB Cloud)** แล้วเชื่อมเข้ากับ **Render Web Service** ครับ

### ขั้นตอนย่อ:
1. สร้างฐานข้อมูล MySQL ฟรีบน Cloud (เช่น **Aiven for MySQL** หรือ **TiDB Cloud Serverless**)
2. Import ไฟล์ `khamoo.sql` เข้าฐานข้อมูลบน Cloud (ผ่าน DBeaver / MySQL Workbench / CLI หรือปล่อยให้แอปสร้างจาก `khamoo.sql` อัตโนมัติเมื่อเปิดครั้งแรก)
3. อัปโหลดโค้ดขึ้น **GitHub** (ต้องมี `khamoo.sql`, `database.js`, `server.js`, `package.json`)
4. สร้าง **Web Service** บน [Render](https://render.com) เชื่อมกับ GitHub Repo:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Environment Variables:** ใส่ `MYSQL_URL` (หรือ `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`, `MYSQL_SSL=true`)
5. กด Deploy แล้วเช็คสถานะได้ที่ `/api/health`

---

## 🔐 บัญชีเข้าสู่ระบบพนักงาน (Staff Login)

สำหรับเข้าใช้งานที่ `/admin.html`:

| บทบาท | ชื่อผู้ใช้ (Username) | รหัสผ่าน (Password) |
|---|---|---|
| 👑 ผู้จัดการร้าน (Manager) | `admin` | `khamoo888` |
| 🎀 พนักงานแคชเชียร์ (Cashier) | `cashier01` | `1234` |
| 👨‍🍳 หัวหน้าครัว (Chef) | `chef01` | `1234` |
