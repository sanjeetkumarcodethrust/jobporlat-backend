import 'dotenv/config';
import connectDB from './config/db.js';
import app from './app.js';

// Connect to database only when starting the server.
connectDB();

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`Server running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`);
});
