
USE dineflow;

-- 1. Display all menu items
SELECT * FROM menu_items;

-- 2. Display all restaurant orders
SELECT * FROM orders
ORDER BY created_at DESC;

-- 3. Display available tables
SELECT * FROM restaurant_tables
WHERE status = 'Available';

-- 4. Display low stock items
SELECT * FROM inventory_items
WHERE quantity <= reorder_level;

-- 5. Calculate total restaurant revenue
SELECT SUM(total_amount) AS total_revenue
FROM orders
WHERE payment_status = 'Paid';

-- 6. Display top selling food items
SELECT item_name, SUM(quantity) AS total_sold
FROM order_items
GROUP BY item_name
ORDER BY total_sold DESC;

-- 7. Display customer information
SELECT * FROM customers;

-- 8. Display staff information
SELECT * FROM staff;
