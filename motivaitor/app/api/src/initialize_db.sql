CREATE TABLE IF NOT EXISTS ToDoGroups (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL UNIQUE
);

INSERT INTO ToDoGroups (id, name)
VALUES (0, 'My Tasks')
ON CONFLICT (id) DO NOTHING;

SELECT setval(
    pg_get_serial_sequence('todogroups', 'id'),
    COALESCE((SELECT MAX(id) FROM ToDoGroups), 0) + 1,
    false
);

CREATE TABLE IF NOT EXISTS ToDoLists (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL UNIQUE,
    dueDate DATE,
    status VARCHAR(9) CHECK (status IN ('Active', 'Completed', 'Overdue')),
    belongsTo INTEGER NOT NULL REFERENCES ToDoGroups(id) ON DELETE CASCADE
);
