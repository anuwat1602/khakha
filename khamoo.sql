-- ============================================================================
-- Khamoo Pastel Shop (ก๋วยเตี๋ยวขาหมู เชียงใหม่) - MySQL Database (.sql)
-- Exported from khamoo.db (Schema + Data)
-- Compatible with: MySQL 5.7+ / MySQL 8.0+ / MariaDB / TiDB Cloud / Aiven
-- ============================================================================
-- วิธีใช้งานในเครื่อง (XAMPP / phpMyAdmin / MySQL Workbench):
--   1. สร้างฐานข้อมูลชื่อ khamoo (Collation: utf8mb4_unicode_ci)
--   2. กด Import ไฟล์ khamoo.sql นี้เข้าไปในฐานข้อมูล khamoo
--
-- วิธีใช้งานบน Cloud MySQL (เช่น Aiven / TiDB Cloud / Railway) สำหรับเชื่อมกับ Render:
--   Import ไฟล์นี้เข้าฐานข้อมูลปลายทาง (เช่น defaultdb หรือ khamoo) ได้ทันที
--   (หรือเปิด AUTO_INIT_DB=true เพื่อให้แอปสร้างตารางจาก khamoo.sql อัตโนมัติตอนเริ่มรัน)
-- ============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS `staff` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(100) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `full_name` VARCHAR(255) NOT NULL,
  `role` VARCHAR(50) NOT NULL,
  `pin` VARCHAR(20) DEFAULT NULL,
  `status` VARCHAR(50) NOT NULL DEFAULT 'active',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_staff_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `staff_sessions` (
  `token` VARCHAR(128) NOT NULL,
  `staff_id` INT NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`token`),
  KEY `idx_staff_sessions_staff_id` (`staff_id`),
  CONSTRAINT `fk_staff_sessions_staff` FOREIGN KEY (`staff_id`) REFERENCES `staff` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `categories` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `slug` VARCHAR(100) NOT NULL,
  `icon` VARCHAR(50) DEFAULT NULL,
  `sort_order` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_categories_slug` (`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `menu_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `category_id` INT NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `description` TEXT,
  `price` DECIMAL(10, 2) NOT NULL,
  `price_special` DECIMAL(10, 2) DEFAULT NULL,
  `image_url` LONGTEXT,
  `badge` VARCHAR(100) DEFAULT NULL,
  `is_popular` TINYINT(1) NOT NULL DEFAULT 0,
  `is_recommended` TINYINT(1) NOT NULL DEFAULT 0,
  `in_stock` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_menu_items_category_id` (`category_id`),
  CONSTRAINT `fk_menu_items_category` FOREIGN KEY (`category_id`) REFERENCES `categories` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `orders` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `order_number` VARCHAR(64) NOT NULL,
  `order_type` VARCHAR(50) NOT NULL,
  `table_number` VARCHAR(100) DEFAULT NULL,
  `customer_name` VARCHAR(255) NOT NULL,
  `customer_phone` VARCHAR(100) DEFAULT NULL,
  `delivery_address` TEXT,
  `special_note` TEXT,
  `total_amount` DECIMAL(10, 2) NOT NULL,
  `payment_method` VARCHAR(50) NOT NULL DEFAULT 'promptpay',
  `payment_status` VARCHAR(50) NOT NULL DEFAULT 'pending',
  `status` VARCHAR(50) NOT NULL DEFAULT 'pending',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_orders_order_number` (`order_number`),
  KEY `idx_orders_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `order_items` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `order_id` INT NOT NULL,
  `menu_item_id` INT DEFAULT NULL,
  `item_name` VARCHAR(255) NOT NULL,
  `option_size` VARCHAR(50) NOT NULL DEFAULT 'normal',
  `pork_preference` VARCHAR(100) DEFAULT NULL,
  `soup_type` VARCHAR(100) DEFAULT NULL,
  `noodle_type` VARCHAR(100) DEFAULT NULL,
  `extra_toppings` TEXT,
  `notes` TEXT,
  `unit_price` DECIMAL(10, 2) NOT NULL,
  `quantity` INT NOT NULL,
  `subtotal` DECIMAL(10, 2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_order_items_order_id` (`order_id`),
  CONSTRAINT `fk_order_items_order` FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `reviews` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `customer_name` VARCHAR(255) NOT NULL,
  `rating` INT NOT NULL,
  `comment` TEXT,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `settings` (
  `key` VARCHAR(100) NOT NULL,
  `value` TEXT,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ข้อมูลตาราง `staff` (3 แถว)
INSERT IGNORE INTO `staff` (`id`, `username`, `password_hash`, `full_name`, `role`, `pin`, `status`, `created_at`) VALUES
  (1, 'admin', 'cb92e85649c67aa9f9b685ff5e434bfca7e783f13e533be7cdc4a3060ccc9a8e', 'คุณหวาน ผู้จัดการร้าน 🌸', 'manager', '8888', 'active', '2026-11-21 09:56:54'),
  (2, 'cashier01', 'ade3ac1af0c2e0870398b16aa6822452a0d92ab6adc290ae9006a8c7f680d70f', 'น้องมะลิ แคชเชียร์ 🎀', 'cashier', '1111', 'active', '2026-11-21 09:56:54'),
  (3, 'chef01', 'ade3ac1af0c2e0870398b16aa6822452a0d92ab6adc290ae9006a8c7f680d70f', 'เชฟสมหมาย หัวหน้าครัว 👨‍🍳', 'chef', '2222', 'active', '2026-11-21 09:56:54');

-- ข้อมูลตาราง `staff_sessions` (2 แถว)
INSERT IGNORE INTO `staff_sessions` (`token`, `staff_id`, `created_at`) VALUES
  ('08d08d520532017059ec0cb18c0c22f86f8dcd05ba4e6387d1e5dcf7e61b689e', 2, '2026-11-21 09:58:31'),
  ('98cf8b6576d7adc35cbda5caeeba3176a69e4fb9276f519e03d77600e2b9f331', 2, '2026-12-05 02:04:39');

-- ข้อมูลตาราง `categories` (4 แถว)
INSERT IGNORE INTO `categories` (`id`, `name`, `slug`, `icon`, `sort_order`) VALUES
  (1, 'ก๋วยเตี๋ยว & เกาเหลาขาหมู', 'khamoo', '🍜', 1),
  (2, 'ก๋วยเตี๋ยว & เกาเหลารวมหมู', 'pork', '🍲', 2),
  (3, 'เย็นตาโฟ', 'yentafo', '🍥', 3),
  (4, 'เมนูเพิ่มเติม', 'addon', '🍚', 4);

-- ข้อมูลตาราง `menu_items` (11 แถว)
INSERT IGNORE INTO `menu_items` (`id`, `category_id`, `name`, `description`, `price`, `price_special`, `image_url`, `badge`, `is_popular`, `is_recommended`, `in_stock`, `created_at`) VALUES
  (1, 1, 'ก๋วยเตี๋ยวขาหมู', 'ก๋วยเตี๋ยวขาหมูตุ๋นเปื่อยนุ่ม น้ำซุปเข้มข้นหอมเครื่องเทศ เลือกน้ำซุปและเส้นได้ตามชอบ', 79, NULL, 'image/imgkhamoo.jpg', 'แนะนำ', 1, 1, 1, '2026-12-05 01:41:48'),
  (2, 1, 'ก๋วยเตี๋ยวขาหมู จัมโบ้', 'ก๋วยเตี๋ยวขาหมูชามใหญ่จัดเต็ม ทั้งเนื้อ หนัง และขาหมูตุ๋นชิ้นโต อิ่มจุใจ', 99, NULL, 'https://images.unsplash.com/photo-1555126634-323283e090fa?w=600&auto=format&fit=crop&q=80', 'จัมโบ้', 1, 1, 1, '2026-12-05 01:41:48'),
  (3, 1, 'เกาเหลาขาหมู', 'เกาเหลาขาหมูตุ๋นเข้มข้น จัดเต็มขาหมูเนื้อนุ่มหนังเด้ง ทานคู่ข้าวเปล่าเข้ากันลงตัว', 85, NULL, 'https://images.unsplash.com/photo-1547592180-85f173990554?w=600&auto=format&fit=crop&q=80', 'ยอดนิยม', 1, 1, 1, '2026-12-05 01:41:48'),
  (4, 1, 'เกาเหลาขาหมู จัมโบ้', 'เกาเหลาขาหมูชามพิเศษไซส์จัมโบ้ ขาหมูแน่นชาม น้ำซุปกลมกล่อม', 105, NULL, 'https://images.unsplash.com/photo-1582878826629-29b7ad1cdc43?w=600&auto=format&fit=crop&q=80', 'จัดเต็ม', 0, 1, 1, '2026-12-05 01:41:48'),
  (5, 2, 'ก๋วยเตี๋ยวรวมหมู', 'ก๋วยเตี๋ยวรวมหมู หมูสับ ลูกชิ้นหมู และเครื่องเคียงครบครัน เลือกน้ำซุปและเส้นได้', 60, NULL, 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?w=600&auto=format&fit=crop&q=80', '', 1, 0, 1, '2026-12-05 01:41:48'),
  (6, 2, 'เกาเหลารวมหมู', 'เกาเหลารวมหมูร้อนๆ ซุปเข้มข้น พร้อมหมูสับและลูกชิ้นหมูเต็มคำ', 60, NULL, 'https://images.unsplash.com/photo-1547592180-85f173990554?w=600&auto=format&fit=crop&q=80', '', 0, 0, 1, '2026-12-05 01:41:48'),
  (7, 3, 'เย็นตาโฟ', 'เย็นตาโฟซอสสูตรเฉพาะของทางร้าน เครื่องแน่น เกี๊ยวกรอบ ลูกชิ้นปลา เลือกเส้นได้ตามชอบ', 60, NULL, 'https://images.unsplash.com/photo-1555126634-323283e090fa?w=600&auto=format&fit=crop&q=80', '', 1, 1, 1, '2026-12-05 01:41:48'),
  (8, 3, 'เย็นตาโฟ ต้มยำ', 'เย็นตาโฟต้มยำรสจัดจ้าน หอมพริกมะนาว เปรี้ยวเผ็ดกลมกล่อมลงตัว', 60, NULL, 'https://images.unsplash.com/photo-1582878826629-29b7ad1cdc43?w=600&auto=format&fit=crop&q=80', 'รสเด็ด', 1, 1, 1, '2026-12-05 01:41:48'),
  (9, 4, 'ข้าวเปล่า', 'ข้าวสวยหอมมะลิร้อนๆ นุ่มเรียงเม็ด เหมาะสำหรับทานคู่กับเกาเหลา', 15, NULL, 'https://images.unsplash.com/photo-1516684732162-798a0062be99?w=600&auto=format&fit=crop&q=80', '', 0, 0, 1, '2026-12-05 01:41:48'),
  (10, 4, 'เกี๊ยวทอด', 'เกี๊ยวทอดกรอบใหม่ทุกวัน ทานเล่นหรือใส่คู่ก๋วยเตี๋ยวก็อร่อย', 15, NULL, 'https://images.unsplash.com/photo-1541696432-82c6da8ce7bf?w=600&auto=format&fit=crop&q=80', '', 1, 0, 1, '2026-12-05 01:41:48'),
  (11, 4, 'แคบหมูไร้มัน', 'แคบหมูไร้มันกรอบฟู สูตรเชียงใหม่แท้ๆ ไม่เลี่ยน ทานคู่ก๋วยเตี๋ยวเข้ากันสุดๆ', 15, NULL, 'https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=600&auto=format&fit=crop&q=80', 'กรอบอร่อย', 1, 1, 1, '2026-12-05 01:41:48');

-- ข้อมูลตาราง `orders` (14 แถว)
INSERT IGNORE INTO `orders` (`id`, `order_number`, `order_type`, `table_number`, `customer_name`, `customer_phone`, `delivery_address`, `special_note`, `total_amount`, `payment_method`, `payment_status`, `status`, `created_at`) VALUES
  (1, 'KM-20261121-001', 'dine-in', 'โต๊ะ 3', 'คุณปอ', '0812345678', NULL, NULL, 125, 'promptpay', 'paid', 'completed', '2026-11-21 09:31:48'),
  (2, 'KM-20261121-002', 'takeaway', NULL, 'คุณเบนซ์', '0898765432', NULL, NULL, 120, 'promptpay', 'paid', 'completed', '2026-11-21 09:31:48'),
  (3, 'KM-20261121-5988', 'dine-in', 'โต๊ะ 8', 'คุณพาสเทล', '081-999-8888', NULL, NULL, 180, 'promptpay', 'paid', 'completed', '2026-11-21 09:34:17'),
  (4, 'KM-20261121-3253', 'dine-in', 'a1', 'บูม', '0842841808', NULL, NULL, 340, 'promptpay', 'paid', 'completed', '2026-11-21 09:47:53'),
  (5, 'KM-20261121-9424', 'dine-in', 'a1', 'บูม', '0842841808', NULL, NULL, 530, 'promptpay', 'paid', 'pending', '2026-11-21 10:16:34'),
  (6, 'KM-20261121-8541', 'dine-in', 'a1', 'บูม', '0842841808', NULL, NULL, 110, 'promptpay', 'paid', 'pending', '2026-11-21 10:18:31'),
  (7, 'KM-20261121-7272', 'dine-in', 'a1', 'บูม', '0842841808', NULL, NULL, 160, 'promptpay', 'paid', 'pending', '2026-11-21 10:19:34'),
  (8, 'KM-20261121-7478', 'dine-in', 'ก', 'บูม', '0842841808', NULL, NULL, 35, 'promptpay', 'paid', 'pending', '2026-11-21 10:32:04'),
  (9, 'KM-20261121-3202', 'dine-in', 'เ', 'ด', 'ด', NULL, NULL, 15, 'promptpay', 'paid', 'pending', '2026-11-21 10:42:02'),
  (10, 'KM-20261121-6756', 'dine-in', 'ก', 'ก', 'ก', NULL, NULL, 35, 'cash', 'pending', 'pending', '2026-11-21 10:42:55'),
  (11, 'KM-20261121-9603', 'delivery', NULL, 'ก', 'ก', 'ัั', NULL, 25, 'promptpay', 'paid', 'pending', '2026-11-21 10:43:17'),
  (12, 'KM-20261121-4506', 'dine-in', 'a1', 'บูม', '0842841808', NULL, NULL, 245, 'promptpay', 'paid', 'completed', '2026-11-21 10:46:47'),
  (13, 'KM-20261122-1071', 'dine-in', 'a1', 'บูม', '0842841808', NULL, NULL, 95, 'promptpay', 'paid', 'completed', '2026-11-22 12:44:43'),
  (14, 'KM-20261122-9415', 'dine-in', 'a1', 'บูม', '0842841808', NULL, NULL, 120, 'promptpay', 'paid', 'completed', '2026-11-22 13:56:20');

-- ข้อมูลตาราง `order_items` (30 แถว)
INSERT IGNORE INTO `order_items` (`id`, `order_id`, `menu_item_id`, `item_name`, `option_size`, `pork_preference`, `soup_type`, `noodle_type`, `extra_toppings`, `notes`, `unit_price`, `quantity`, `subtotal`) VALUES
  (1, 1, 1, 'ข้าวขาหมูเนื้อหนังนุ่มละมุน', 'special', 'เนื้อหนัง', NULL, NULL, 'ไข่ยางมะตูม', 'ขอน้ำราดชุ่มๆ ค่ะ', 75, 1, 75),
  (2, 1, 8, 'ต้มมะระซี่โครงหมูเก๋ากี้', 'normal', NULL, NULL, NULL, NULL, NULL, 50, 1, 50),
  (3, 2, 3, 'ข้าวขาหมูรวมมิตรทรงเครื่อง', 'normal', 'เนื้อหนัง', NULL, NULL, 'ไส้พะโล้', 'แยกน้ำราด', 85, 1, 85),
  (4, 2, 13, 'ชาไทยเย็นนมสดพาสเทล', 'normal', NULL, NULL, NULL, NULL, 'หวานน้อย 50%', 35, 1, 35),
  (5, 3, 1, 'ข้าวขาหมูเนื้อหนังนุ่มละมุน', 'special', 'เนื้อหนัง', NULL, NULL, 'ไข่พะโล้ยางมะตูม', 'ขอน้ำส้มพริกดองเยอะๆ', 90, 2, 180),
  (6, 4, 10, 'ไข่พะโล้ยางมะตูมฟองโต (2 ฟอง)', 'normal', NULL, NULL, NULL, 'ไข่พะโล้ยางมะตูม, ไส้พะโล้ตุ๋น', NULL, 65, 1, 65),
  (7, 4, 13, 'ชาไทยเย็นนมสดพาสเทล', 'normal', NULL, NULL, NULL, 'ไข่พะโล้ยางมะตูม, ไส้พะโล้ตุ๋น', NULL, 75, 1, 75),
  (8, 4, 5, 'ขาหมูจานใหญ่รวมมิตร (กับข้าว)', 'normal', 'เนื้อหนัง', NULL, NULL, 'ไข่พะโล้ยางมะตูม, ไส้พะโล้ตุ๋น', NULL, 200, 1, 200),
  (9, 5, 5, 'ขาหมูจานใหญ่รวมมิตร (กับข้าว)', 'normal', 'เนื้อหนัง', NULL, NULL, '', NULL, 160, 1, 160),
  (10, 5, 2, 'ข้าวคากิเอ็นแก้วดึ๋งดั๋ง', 'normal', 'เนื้อหนัง', NULL, NULL, 'ไส้พะโล้ตุ๋น, ผักกาดดองต้มพิเศษ', NULL, 110, 1, 110),
  (11, 5, 13, 'ชาไทยเย็นนมสดพาสเทล', 'normal', NULL, NULL, NULL, 'ไข่พะโล้ยางมะตูม, ไส้พะโล้ตุ๋น, ผักกาดดองต้มพิเศษ', NULL, 85, 1, 85),
  (12, 5, 11, 'ผักกาดดองผัดน้ำมันงาพาสเทล', 'normal', NULL, NULL, NULL, 'ไส้พะโล้ตุ๋น', NULL, 45, 1, 45),
  (13, 5, 7, 'ไส้หมูพะโล้ตุ๋นยาจีน', 'normal', 'เนื้อหนัง', NULL, NULL, 'ไข่พะโล้ยางมะตูม', NULL, 105, 1, 105),
  (14, 5, 12, 'ข้าวหอมมะลิสุรินทร์ร้อนๆ', 'normal', NULL, NULL, NULL, 'ผักกาดดองต้มพิเศษ', NULL, 25, 1, 25),
  (15, 6, 9, 'ต้มผักกาดดองกระดูกอ่อน', 'normal', NULL, NULL, NULL, '', NULL, 55, 1, 55),
  (16, 6, 9, 'ต้มผักกาดดองกระดูกอ่อน', 'normal', NULL, NULL, NULL, '', NULL, 55, 1, 55),
  (17, 7, 9, 'ต้มผักกาดดองกระดูกอ่อน', 'normal', NULL, NULL, NULL, '', NULL, 55, 1, 55),
  (18, 7, 14, 'น้ำเก๊กฮวยหอมหมื่นลี้เย็นฉ่ำ', 'normal', NULL, NULL, NULL, '', NULL, 25, 1, 25),
  (19, 7, 14, 'น้ำเก๊กฮวยหอมหมื่นลี้เย็นฉ่ำ', 'normal', NULL, NULL, NULL, '', NULL, 25, 1, 25),
  (20, 7, 9, 'ต้มผักกาดดองกระดูกอ่อน', 'normal', NULL, NULL, NULL, '', NULL, 55, 1, 55),
  (21, 8, 12, 'ข้าวหอมมะลิสุรินทร์ร้อนๆ', 'normal', NULL, NULL, NULL, '', NULL, 15, 1, 15),
  (22, 8, 11, 'ผักกาดดองผัดน้ำมันงาพาสเทล', 'normal', NULL, NULL, NULL, '', NULL, 20, 1, 20),
  (23, 9, 12, 'ข้าวหอมมะลิสุรินทร์ร้อนๆ', 'normal', NULL, NULL, NULL, '', NULL, 15, 1, 15),
  (24, 10, 12, 'ข้าวหอมมะลิสุรินทร์ร้อนๆ', 'normal', NULL, NULL, NULL, '', NULL, 15, 1, 15),
  (25, 10, 11, 'ผักกาดดองผัดน้ำมันงาพาสเทล', 'normal', NULL, NULL, NULL, '', NULL, 20, 1, 20),
  (26, 11, 14, 'น้ำเก๊กฮวยหอมหมื่นลี้เย็นฉ่ำ', 'normal', NULL, NULL, NULL, '', NULL, 25, 1, 25),
  (27, 12, 3, 'ข้าวขาหมูรวมมิตรทรงเครื่อง', 'normal', 'เนื้อหนัง', NULL, NULL, '', NULL, 85, 1, 85),
  (28, 12, 5, 'ขาหมูจานใหญ่รวมมิตร (กับข้าว)', 'normal', 'เนื้อหนัง', NULL, NULL, '', NULL, 160, 1, 160),
  (29, 13, 9, 'ต้มผักกาดดองกระดูกอ่อน', 'normal', NULL, NULL, NULL, 'ไข่พะโล้ยางมะตูม, ไส้พะโล้ตุ๋น', NULL, 95, 1, 95),
  (30, 14, 3, 'ข้าวขาหมูรวมมิตรทรงเครื่อง', 'normal', 'เนื้อหนัง', NULL, NULL, 'ไส้พะโล้ตุ๋น, ผักกาดดองต้มพิเศษ', NULL, 120, 1, 120);

-- ข้อมูลตาราง `reviews` (3 แถว)
INSERT IGNORE INTO `reviews` (`id`, `customer_name`, `rating`, `comment`, `created_at`) VALUES
  (1, 'น้องพลอย สายกินจุ 🌸', 5, 'ขาหมูนุ่มละมุนมากกก น้ำพะโล้รสชาติกลมกล่อมไม่เค็มเกินไป ชอบไข่ยางมะตูมที่สุดค่ะ ร้านสีพาสเทลน่ารักมากๆ', '2026-11-21 09:31:48'),
  (2, 'พี่ต้น คนรักคากิ ✨', 5, 'คากิคือที่สุดของที่สุด เอ็นแก้วเคี้ยวเด้งฟินมาก สั่งซุปมะระมาตัดเลี่ยน ซดคล่องคอมากครับ', '2026-11-21 09:31:48'),
  (3, 'คุณเมย์ ปากหวาน 💕', 5, 'ร้านสะอาด สั่งเดลิเวอรี่มาแพ็กเกจน่ารัก แยกน้ำพะโล้กับผักดองมาอย่างดี ชาไทยเย็นอร่อยมาก', '2026-11-21 09:31:48');

-- ข้อมูลตาราง `settings` (8 แถว)
INSERT IGNORE INTO `settings` (`key`, `value`) VALUES
  ('store_name', 'ก๋วยเตี๋ยวขาหมู เชียงใหม่'),
  ('store_slogan', 'อร่อยเข้มข้น จัดเต็มทุกชาม'),
  ('store_status', 'open'),
  ('promptpay_number', '084-284-1808'),
  ('promptpay_name', 'ก๋วยเตี๋ยวขาหมู เชียงใหม่'),
  ('contact_phone', '084-284-1808'),
  ('store_address', 'เชียงใหม่'),
  ('opening_hours', 'เปิดบริการทุกวัน 08:30 - 20:30 น.');

SET FOREIGN_KEY_CHECKS = 1;
