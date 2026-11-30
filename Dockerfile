# Use official Node.js LTS (Alpine) as a lightweight base image
FROM node:20-alpine

# Set working directory inside the container
WORKDIR /app

# Copy only package files first to leverage Docker layer caching for dependencies
COPY app/package*.json ./

# Install dependencies (uses package-lock.json if present)
RUN npm ci --omit=dev || npm install --omit=dev

# Copy the rest of the application source code
COPY app/ .

# App configuration
ENV NODE_ENV=production
ENV PORT=8000

# Document that the container listens on port 8000
EXPOSE 8000

# Start the Node.js application
CMD ["npm", "start"]
