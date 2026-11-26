// Дерекқорды бастапқы JSON файлдарынан қайта толтыру: npm run seed
const { openDb, DB_FILE } = require("./db");
openDb({ forceSeed: true }).close();
console.log("Дайын:", DB_FILE);
