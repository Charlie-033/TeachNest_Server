const { MongoClient, ServerApiVersion } = require("mongodb");
const express = require("express");
const app = express();
const cors = require("cors");
require("dotenv").config();
const port = process.env.PORT || 5001;
const jwt = require("jsonwebtoken");

// middleware
app.use(
  cors({
    origin: ["http://localhost:5173"],
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
app.use(express.json());

// Middlewares
// Jwt generate
app.post("/jwt", async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).send({ message: "Invalid user info" });
  }

  const token = jwt.sign({ email }, process.env.JWT_SECRET_KEY);
  res.send({ token, message: "JWT Created Successfully!" });
});

// verify JWT Token
const verifyJwt = (req, res, next) => {
  const authHeader = req.headers.authorization;

  // 1. Check if token exists
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).send({ message: "Unauthorized Access!" });
  }

  const token = authHeader.split(" ")[1];

  // 2. Verify token
  jwt.verify(token, process.env.JWT_SECRET_KEY, (err, decoded) => {
    if (err) {
      console.error("JWT Verification Error:", err);
      return res.status(401).send({ message: "Unauthorized Access!" });
    }

    // 3. Attach decoded data (e.g. email) to request
    req.tokenEmail = decoded.email;
    next();
  });
};

// Database Connection and collection
const uri = process.env.MONGODB_URL;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

async function run() {
  try {
    // Connect the client to the server	(optional starting in v4.7)
    await client.connect();
    const db = client.db("TeachNest");
    const usersCollection = db.collection("users");
    const teacherRequestsCollection = db.collection("teacherRequests");

    // Role based middleware
    // verifyAdmin middleware
    const verifyAdmin = async (req, res, next) => {
      const email = req.tokenEmail;
      const user = await usersCollection.findOne({ email });

      if (!user || user.role !== "admin") {
        return res.status(403).send({ message: "Forbidden: Admins only!" });
      }

      next();
    };

    // verifyTeacher middleware
    const verifyTeacher = async (req, res, next) => {
      const email = req.tokenEmail;
      const user = await usersCollection.findOne({ email });

      if (!user || user.role !== "teacher") {
        return res.status(403).send({ message: "Forbidden: Teachers only!" });
      }

      next();
    };

    // verifyStudent middleware
    const verifyStudent = async (req, res, next) => {
      const email = req.tokenEmail;
      const user = await req.db.collection("users").findOne({ email });

      if (!user || user.role !== "student") {
        return res.status(403).send({ message: "Forbidden: Students only!" });
      }

      next();
    };

    // Users Zone
    // Create user
    app.post("/users", async (req, res) => {
      try {
        const { email } = req.body;
        const userExist = await usersCollection.findOne({ email });
        if (userExist) {
          const updateUser = await usersCollection.updateOne(
            { email },
            { $set: { last_logged_in: new Date() } },
            { upsert: true }
          );
          return res.status(200).send({
            message: "User already existed. last_logged_in updated!",
            updated: true,
            inserted: false,
            updateUser,
          });
        }
        const newUser = req.body;
        const result = await usersCollection.insertOne(newUser);
        res.send(result);
      } catch {
        res.status(500).send({ message: "Internal server error!" });
      }
    });

    // GET user by email
    app.get("/users/email", verifyJwt, async (req, res) => {
      const email = req.query.email;
      const decodedEmail = req.tokenEmail;

      console.log("User from JWT ==>", decodedEmail);
      console.log("User from query ==>", email);
      if (decodedEmail !== email) {
        res.status(403).send({ message: "Forbidden Access!" });
      }
      try {
        if (!email) {
          return res
            .status(400)
            .json({ message: "Email query parameter is required." });
        }

        const user = await usersCollection.findOne({ email });

        if (!user) {
          return res.status(404).json({ message: "User not found." });
        }

        res.send(user);
      } catch (error) {
        console.error("Error fetching user by email:", error);
        res.status(500).json({ message: "Internal server error." });
      }
    });

    // Get a user role
    app.get("/users/role", verifyJwt, async (req, res) => {
      const email = req.query.email;

      if (req.tokenEmail !== email) {
        return res.status(403).send({ message: "Forbidden Access!" });
      }
      if(!email){
        return res.status(400).send({error: 'Email is required!'})
      }

      try {
        const user = await usersCollection.findOne({ email });
        if (!user) return res.status(404).send({ role: "student" });

        res.send({ role: user.role });
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });

    //Teachers Zone
    // Be a teacher
    app.post("/teacher-requests", verifyJwt, async (req, res) => {
      try {
        const request = req.body;

        // Check for existing request by email + category
        const existing = await teacherRequestsCollection.findOne({
          email: request.email,
          category: request.category,
        });

        if (existing) {
          return res.status(400).send({
            message: `You have already submitted a request for the ${request.category} category.`,
          });
        }

        // Insert new request
        const result = await teacherRequestsCollection.insertOne(request);
        res.status(201).send(result);
      } catch (err) {
        console.error("Error submitting teacher request:", err);
        res.status(500).send({ message: "Failed to submit request" });
      }
    });

    // Resubmitting request
    app.patch(
      "/teacher-requests/:email/resubmit",
      verifyJwt,
      async (req, res) => {
        const email = req.params.email;
        try {
          const result = await teacherRequestsCollection.updateOne(
            { email },
            {
              $set: {
                status: "pending",
                requested_at: new Date(),
              },
            }
          );

          if (result.modifiedCount === 0) {
            return res
              .status(404)
              .send({ message: "Request not found or already pending." });
          }

          res.send({ message: "Request resubmitted successfully." });
        } catch (error) {
          console.error("Resubmit error:", error);
          res.status(500).send({ message: "Internal server error." });
        }
      }
    );

    // Send a ping to confirm a successful connection
    await client.db("admin").command({ ping: 1 });
    console.log(
      "Pinged your deployment. You successfully connected to MongoDB!"
    );
  } finally {
    // Ensures that the client will close when you finish/error
    // await client.close();
  }
}
run().catch(console.dir);

// Running server
app.get("/", async (req, res) => {
  res.send("Teach_Nest is running well!...");
});

app.listen(port, () => {
  console.log(`Server is running on http://localhost:${port}`);
});
