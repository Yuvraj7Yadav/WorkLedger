const mongoose = require("mongoose");
const dns = require("dns");

// Keep system DNS by default; fall back to public DNS only if local SRV resolution fails

const connectDB = async (customUri) => {
    const uri = customUri || process.env.MONGODB_URI;

    if (!uri) {
        const message = "MONGODB_URI is not defined in environment variables.";
        if (process.env.NODE_ENV === "test") {
            throw new Error(message);
        }
        console.error("MongoDB connection failed!");
        console.error(message);
        process.exit(1);
    }

    const options = {
        maxPoolSize: process.env.MONGODB_MAX_POOL_SIZE ? parseInt(process.env.MONGODB_MAX_POOL_SIZE, 10) : 20,
        minPoolSize: process.env.MONGODB_MIN_POOL_SIZE ? parseInt(process.env.MONGODB_MIN_POOL_SIZE, 10) : 2,
        serverSelectionTimeoutMS: 10000,
        socketTimeoutMS: 45000
    };

    try {
        const connection = await mongoose.connect(uri, options);

        console.log("MongoDB connected successfully!");
        console.log(`Host: ${connection.connection.host}`);
        return connection;
    } catch (error) {
        if (process.env.NODE_ENV !== "production" && String(error.message || "").includes("querySrv")) {
            try {
                dns.setServers(["8.8.8.8", "1.1.1.1"]);
                const retryConn = await mongoose.connect(uri, options);
                console.log("MongoDB connected successfully via fallback DNS!");
                console.log(`Host: ${retryConn.connection.host}`);
                return retryConn;
            } catch (retryErr) {
                console.error("MongoDB connection failed!");
                console.error(retryErr.message);
                if (process.env.NODE_ENV === "test") throw retryErr;
                process.exit(1);
            }
        }
        console.error("MongoDB connection failed!");
        console.error(error.message);
        if (process.env.NODE_ENV === "test") {
            throw error;
        }
        process.exit(1);
    }
};

module.exports = connectDB;
