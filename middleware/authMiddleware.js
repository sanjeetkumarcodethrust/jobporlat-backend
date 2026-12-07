import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../models/User.js';

const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    /^Bearer\s+/i.test(req.headers.authorization)
  ) {
    try {
<<<<<<< HEAD
      token = req.headers.authorization.split(/\s+/)[1]?.trim();

      if (!token || token === 'null' || token === 'undefined') {
        res.status(401);
        return next(new Error('Not authorized, no token provided'));
      }

      if (!process.env.JWT_SECRET) {
        res.status(500);
        return next(new Error('Server configuration error: JWT_SECRET is not set'));
      }
=======
      token = req.headers.authorization.split(' ')[1]?.trim();

      if (!token) {
        res.status(401);
        return next(new Error('Not authorized, no token provided'));
      }
>>>>>>> 6be996f5ac7d087066d8a48811483f35c79f49b4

      const decoded = jwt.verify(token, process.env.JWT_SECRET);

      if (!decoded.id || !mongoose.Types.ObjectId.isValid(decoded.id)) {
        res.status(401);
        return next(new Error('Not authorized, invalid token payload'));
      }

      req.user = await User.findById(decoded.id).select('-password');

      if (!req.user) {
        res.status(401);
        return next(new Error('Not authorized, user not found'));
      }

      return next();
    } catch (error) {
      res.status(401);
      return next(error);
    }
  }

  res.status(401);
  return next(new Error('Not authorized, no token provided'));
};

const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403);
      return next(
        new Error(`User role ${req.user ? req.user.role : 'guest'} is not authorized to access this route`)
      );
    }
    next();
  };
};

export { protect, authorize };
