
USE dineflow;

INSERT INTO menu_items
(name, category, description, price, food_type, available)
VALUES
('Paneer Tikka', 'Starters', 'Grilled paneer with spices', 240, 'Veg', TRUE),
('Butter Chicken', 'Main Course', 'Creamy chicken curry', 360, 'Non-Veg', TRUE),
('Veg Biryani', 'Rice', 'Vegetable basmati biryani', 260, 'Veg', TRUE),
('Masala Dosa', 'South Indian', 'Crispy dosa with potato filling', 150, 'Veg', TRUE),
('Chocolate Brownie', 'Desserts', 'Chocolate brownie with sauce', 120, 'Veg', TRUE);

INSERT INTO restaurant_tables
(table_name, capacity, status, location)
VALUES
('Table 04', 4, 'Available', 'Main Hall'),
('Table 05', 2, 'Available', 'Window'),
('Table 06', 6, 'Available', 'Garden');
