const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
const express = require("express");
const app = express();
const cors = require("cors");
require("dotenv").config();
const port = process.env.PORT || 5001;
const jwt = require("jsonwebtoken");
const stripe = require("stripe")(process.env.PAYMENT_SECRET_KEY);

// middleware
// app.use(
//   cors({
//     origin: ["http://localhost:5173"],
//     credentials: true,
//     allowedHeaders: ["Content-Type", "Authorization"], ////for cookie
//   })
// );
app.use(cors());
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
    // await client.connect();
    const db = client.db("TeachNest");
    const usersCollection = db.collection("users");
    const teacherRequestsCollection = db.collection("teacherRequests");
    const classesCollection = db.collection("classes");
    const assignmentCollection = db.collection("assignments");
    const submissionCollection = db.collection("submissions");
    const feedbackCollection = db.collection("feedbacks");
    const paymentCollection = db.collection("payments");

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
      const user = await usersCollection.findOne({ email });

      if (!user || user.role !== "student") {
        return res.status(403).send({ message: "Forbidden: Students only!" });
      }

      next();
    };

    // verify Teacher or Admin middleware
    const verifyTeacherOrAdmin = async (req, res, next) => {
      const email = req.tokenEmail;

      try {
        const user = await req.db.collection("users").findOne({ email });

        if (!user || (user.role !== "admin" && user.role !== "teacher")) {
          return res
            .status(403)
            .send({ message: "Forbidden: Only admins or teachers allowed!" });
        }

        next();
      } catch (error) {
        console.error("Error in verifyTeacherOrAdmin:", error);
        res.status(500).send({ message: "Server error checking user role" });
      }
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
      if (!email) {
        return res.status(400).send({ error: "Email is required!" });
      }

      try {
        const user = await usersCollection.findOne({ email });
        if (!user) return res.status(404).send({ role: "student" });

        res.send({ role: user.role });
      } catch (err) {
        res.status(500).send({ message: err.message });
      }
    });
    // PATCH user info
    app.patch("/users/email/:email", verifyJwt, async (req, res) => {
      const email = req.params.email;
      const updateData = req.body;

      const result = await usersCollection.updateOne(
        { email },
        { $set: updateData }
      );

      res.send(result);
    });

    //Teachers Zone*********************
    app.post("/teacher-requests", verifyJwt, async (req, res) => {
      try {
        const request = req.body;

        // // ✅ Ensure users can only submit for their own email
        // if (req.tokenEmail !== request.email) {
        //   return res.status(403).send({ message: "Forbidden: Email mismatch" });
        // }

        // Check if user already submitted any request
        const existing = await teacherRequestsCollection.findOne({
          email: request.email,
        });

        if (existing) {
          return res.status(400).send({
            message: `You have already submitted a teacher request.`,
          });
        }

        // Insert the request with default "pending" status
        request.status = "pending";
        const result = await teacherRequestsCollection.insertOne(request);
        res.status(201).send(result);
      } catch (err) {
        console.error("Error submitting teacher request:", err);
        res.status(500).send({ message: "Failed to submit request" });
      }
    });

    // GET all teacher requests
    app.get("/teacher-requests", verifyJwt, verifyAdmin, async (req, res) => {
      try {
        const result = await teacherRequestsCollection.find().toArray();
        res.send(result);
      } catch (error) {
        console.error("Failed to fetch teacher requests:", error);
        res.status(500).send({ message: "Failed to fetch teacher requests" });
      }
    });

    // Resubmitting request
    app.patch(
      "/teacher-requests/:email/resubmit",
      verifyJwt,
      verifyTeacher,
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

    // PATCH teacher request status
    app.patch("/teacher-requests/:id", verifyJwt, async (req, res) => {
      const { status } = req.body;
      const id = req.params.id;
      const result = await teacherRequestsCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: { status } }
      );
      res.send(result);
    });

    // Class added by teacher
    app.post("/classes", verifyJwt, verifyTeacher, async (req, res) => {
      const classData = req.body;
      classData.createdAt = new Date();

      try {
        const result = await classesCollection.insertOne(classData);
        res.send(result);
      } catch (error) {
        console.error("Error inserting class:", error);
        res.status(500).send({ message: "Failed to add class", error });
      }
    });
    // GET classes by teacher email
    app.get("/classes/teacher", verifyJwt, verifyTeacher, async (req, res) => {
      const email = req.query.email;
      if (!email) return res.status(400).send({ message: "Email required" });

      const classes = await classesCollection.find({ email }).toArray();
      res.send(classes);
    });

    // GET class by ID
    app.get("/classes/:id", verifyJwt, async (req, res) => {
      try {
        const id = req.params.id;

        const classItem = await classesCollection.findOne({
          _id: new ObjectId(id),
        });

        if (!classItem) {
          return res.status(404).send({ message: "Class not found" });
        }

        res.send(classItem);
      } catch (err) {
        console.error("Error fetching class:", err);
        res.status(500).send({ message: "Server error fetching class" });
      }
    });
    // DELETE class by ID
    app.delete("/classes/:id", verifyJwt, verifyTeacher, async (req, res) => {
      const classId = req.params.id;

      try {
        const result = await classesCollection.deleteOne({
          _id: new ObjectId(classId),
        });

        if (result.deletedCount === 0) {
          return res.status(404).send({ message: "Class not found" });
        }

        res.send({ message: "Class deleted successfully", result });
      } catch (error) {
        console.error("Error deleting class:", error);
        res.status(500).send({ message: "Failed to delete class" });
      }
    });
    // Update class by ID
    app.patch("/classes/:id", verifyJwt, verifyTeacher, async (req, res) => {
      const id = req.params.id;
      const updated = req.body;

      const result = await classesCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: updated }
      );

      res.send(result);
    });

    // POST new assignment
    app.post("/assignments", verifyJwt, verifyTeacher, async (req, res) => {
      const newAssignment = req.body;
      const result = await assignmentCollection.insertOne(newAssignment);
      res.send(result);
    });

    // GET total assignment count
    app.get(
      "/assignments/count/:classId",
      verifyJwt,
      verifyTeacher,
      async (req, res) => {
        const classId = req.params.classId;
        const count = await assignmentCollection.countDocuments({
          classId,
        });
        res.send({ count });
      }
    );

    // Admin Zone*********************
    // Get all classes (Admin)
    app.get("/classes", verifyJwt, verifyAdmin, async (req, res) => {
      try {
        const classes = await classesCollection.find().toArray();
        res.send(classes);
      } catch (error) {
        console.error("Failed to fetch classes:", error);
        res.status(500).send({ message: "Server error fetching classes" });
      }
    });

    // Update class status
    app.patch("/class/:id", verifyJwt, verifyAdmin, async (req, res) => {
      try {
        const classId = req.params.id;
        const { status } = req.body;

        if (!["accepted", "rejected"].includes(status)) {
          return res.status(400).send({ message: "Invalid status value" });
        }

        const result = await classesCollection.updateOne(
          { _id: new ObjectId(classId) },
          { $set: { status } }
        );

        if (result.modifiedCount === 0) {
          return res
            .status(404)
            .send({ message: "Class not found or already updated" });
        }

        res.send({ message: `Class status updated to ${status}`, result });
      } catch (error) {
        console.error("Error updating class status:", error);
        res.status(500).send({ message: "Server error updating class status" });
      }
    });

    // Update user role conditionally(Make admin, role change for teacher request reject/accept)
    app.patch(
      "/users/role/:email",
      verifyJwt,
      verifyAdmin,
      async (req, res) => {
        try {
          const email = req.params.email;
          const { role } = req.body;

          const validRoles = ["admin", "teacher", "student"];
          if (!role || !validRoles.includes(role)) {
            return res.status(400).send({ message: "Invalid role provided" });
          }

          const result = await usersCollection.updateOne(
            { email },
            { $set: { role } }
          );

          if (result.modifiedCount === 0) {
            return res
              .status(404)
              .send({ message: "User not found or role unchanged" });
          }

          res.send({ message: `Role updated to ${role}`, result });
        } catch (err) {
          console.error("Error updating user role:", err);
          res.status(500).send({ message: "Server error updating role" });
        }
      }
    );

    // Get all users
    app.get("/users", verifyJwt, verifyAdmin, async (req, res) => {
      const search = req.query.search || "";
      const users = await usersCollection
        .find({
          $or: [
            { name: { $regex: search, $options: "i" } },
            { email: { $regex: search, $options: "i" } },
          ],
        })
        .toArray();

      res.send(users);
    });

    // GET total assignment count
    app.get(
      "/assignments/count/admin/:classId",
      verifyJwt,
      verifyAdmin,
      async (req, res) => {
        try {
          const classId = req.params.classId;

          const count = await assignmentCollection.countDocuments({
            classId,
          });

          res.send({ count });
        } catch (error) {
          console.error("Error counting assignments:", error);
          res.status(500).send({ message: "Internal server error" });
        }
      }
    );

    // GET class by ID
    app.get("/classes/admin/:id", verifyJwt, verifyAdmin, async (req, res) => {
      try {
        const id = req.params.id;

        const classItem = await classesCollection.findOne({
          _id: new ObjectId(id),
        });

        if (!classItem) {
          return res.status(404).send({ message: "Class not found" });
        }

        res.send(classItem);
      } catch (err) {
        console.error("Error fetching class:", err);
        res.status(500).send({ message: "Server error fetching class" });
      }
    });

    // // Student Endpoint

    // ✅ Get all approved classes
    app.get("/class/approved", async (req, res) => {
      const page = parseInt(req.query.page) || 1;
      const limit = parseInt(req.query.limit) || 9;
      const skip = (page - 1) * limit;

      const query = { status: "accepted" };
      const total = await classesCollection.countDocuments(query);

      const data = await classesCollection
        .find(query)
        .skip(skip)
        .limit(limit)
        .sort({ enrolled: -1 }) // optional: sort by popularity
        .toArray();

      res.send({
        data,
        totalPages: Math.ceil(total / limit),
        currentPage: page,
      });
    });

    // GET accepted class by ID
    app.get(
      "/class/approved/:id",
      verifyJwt,
      verifyStudent,
      async (req, res) => {
        try {
          const id = req.params.id;

          const approvedClass = await classesCollection.findOne({
            _id: new ObjectId(id),
            status: "accepted",
          });

          if (!approvedClass) {
            return res
              .status(404)
              .send({ message: "Class not found or not accepted" });
          }

          res.send(approvedClass);
        } catch (error) {
          console.error("Error fetching approved class:", error);
          res.status(500).send({ message: "Failed to fetch class by ID" });
        }
      }
    );

    // Create stripe payment intent
    app.post("/create-payment-intent", verifyJwt, async (req, res) => {
      const { classId } = req.body;

      if (!classId) {
        return res.status(400).send({ message: "Class ID is required" });
      }

      try {
        const selectedClass = await classesCollection.findOne({
          _id: new ObjectId(classId),
        });

        if (!selectedClass) {
          return res.status(404).send({ message: "Class not found" });
        }

        const totalPrice = Math.round(selectedClass?.price * 100); // use 'price' instead of 'amount'

        const paymentIntent = await stripe.paymentIntents.create({
          amount: totalPrice, // amount in cents
          currency: "usd",
          payment_method_types: ["card"],
        });

        res.send({ clientSecret: paymentIntent.client_secret });
      } catch (error) {
        console.error("Stripe PaymentIntent error:", error);
        res.status(500).send({ error: error.message });
      }
    });

    //** */ Record payment history and update payment status
    app.post("/payments", verifyJwt, async (req, res) => {
      const { classId, email, amount, paymentMethod, transactionId } = req.body;

      if (!email || !classId || !amount) {
        return res
          .status(400)
          .send({ message: "Require email, classId, and amount!" });
      }

      try {
        // ✅ Check if user already paid for this class
        const existingPayment = await paymentCollection.findOne({
          classId,
          email,
        });

        if (existingPayment) {
          return res
            .status(409)
            .send({ message: "You have already paid for this class." });
        }

        // ✅ Update class's enrolled count
        const updateResult = await classesCollection.updateOne(
          { _id: new ObjectId(classId) },
          { $inc: { enrolled: 1 } }
        );

        if (updateResult.modifiedCount === 0) {
          return res
            .status(404)
            .send({ message: "Class not found or already updated." });
        }

        // ✅ Insert payment record
        const paymentDoc = {
          classId,
          email,
          amount,
          paymentMethod,
          transactionId,
          paid_at: new Date(),
        };

        const paymentResult = await paymentCollection.insertOne(paymentDoc);

        res.status(201).send({
          message: "Payment successful and stored in DB.",
          paymentResult,
        });
      } catch (error) {
        console.error("Payment error:", error);
        res.status(500).send({ message: "Server error", error });
      }
    });
    // GET /payments/status
    app.get("/payments/status", verifyJwt, verifyStudent, async (req, res) => {
      const { email, classId } = req.query;

      if (!email || !classId) {
        return res.status(400).send({ paid: false });
      }

      const existing = await paymentCollection.findOne({ email, classId });

      res.send({ paid: !!existing });
    });

    // Students Enrolled Classes
    app.get("/enrolled-classes", verifyJwt, verifyStudent, async (req, res) => {
      const email = req.query.email;
      if (!email) return res.status(400).send({ message: "Email required" });

      //* Get all payment records
      const payments = await paymentCollection.find({ email }).toArray();
      const classIds = payments.map((p) => new ObjectId(p.classId));

      //* Fetch class details from class collection
      const enrolledClasses = await classesCollection
        .find({ _id: { $in: classIds } })
        .toArray();

      res.send(enrolledClasses);
    });

    // Assignment by classId
    app.get("/assignments/:classId", verifyJwt, async (req, res) => {
      const { classId } = req.params;
      const assignments = await assignmentCollection
        .find({ classId })
        .toArray();
      res.send(assignments);
    });

    // POST : Submit an Assignment
    app.post("/submissions", verifyJwt, verifyStudent, async (req, res) => {
      const { classId, assignmentId, studentEmail, submissionText } = req.body;
      // console.log(classId,assignmentId,studentEmail,submissionText)

      if (!classId || !assignmentId || !studentEmail || !submissionText) {
        return res.status(400).send({ message: "Missing required fields" });
      }

      // Check if already submitted
      const existing = await submissionCollection.findOne({
        assignmentId,
        studentEmail,
      });
      if (existing) {
        return res.status(409).send({ message: "Already submitted" });
      }

      const submissionDoc = {
        classId,
        assignmentId,
        studentEmail,
        submissionText,
        submittedAt: new Date(),
      };

      // Insert submission
      const result = await submissionCollection.insertOne(submissionDoc);

      // Increment assignment submission count
      await assignmentCollection.updateOne(
        { _id: new ObjectId(assignmentId) },
        { $inc: { submissionCount: 1 } }
      );

      res.status(201).send({ message: "Submission successful", result });
    });

    // Count total assignment submissions for a class
    app.get("/submissions/count/:classId", verifyJwt, async (req, res) => {
      const classId = req.params.classId;

      try {
        const count = await submissionCollection.countDocuments({
          classId: classId,
        });

        res.send({ count });
      } catch (err) {
        console.error("Error counting submissions:", err);
        res.status(500).send({ message: "Failed to count submissions" });
      }
    });

    // Feedback of a class (POST)
    app.post("/feedback", verifyJwt, verifyStudent, async (req, res) => {
      const { classId, email, rating, description } = req.body;
      console.log(classId, email, rating, description);

      if (!classId || !email || !rating || !description) {
        return res.status(400).send({ message: "Missing TER fields" });
      }
      const objectClassId = new ObjectId(classId);

      const existing = await feedbackCollection.findOne({
        classId: objectClassId,
        email,
      });

      if (existing) {
        return res.status(409).send({ message: "Feedback already submitted" });
      }

      // Fetch class info
      const classData = await classesCollection.findOne({ _id: objectClassId });
      if (!classData) {
        return res.status(404).send({ message: "Class not found" });
      }

      const report = {
        title: classData.title,
        classId,
        email,
        teacherName: classData.name,
        rating,
        description,
        submittedAt: new Date(),
      };

      const result = await feedbackCollection.insertOne(report);
      res.status(201).send({ message: "TER submitted", result });
    });

    // GET feedback for carousel
    app.get("/feedbacks", async (req, res) => {
      try {
        const feedbacks = await feedbackCollection.find().toArray();
        res.send(feedbacks);
      } catch (err) {
        res.status(500).send({ message: "Failed to fetch feedbacks" });
      }
    });

    // Sorting section
    // Get Top Enrolled Classes
    app.get("/sort/popular-class", async (req, res) => {
      try {
        const classes = await classesCollection
          .find({ status: "accepted" }) // only accepted/approved classes
          .sort({ enrolled: -1 }) // sort by highest enrollment
          .limit(6)
          .toArray();

        res.send(classes);
      } catch (error) {
        console.error("Failed to fetch popular classes:", error);
        res.status(500).send({ message: "Internal Server Error" });
      }
    });

    // Get website stats
    app.get("/website-stats", async (req, res) => {
      try {
        const totalUsers = await usersCollection.estimatedDocumentCount();
        const totalClasses = await classesCollection.countDocuments({
          status: "accepted",
        });
        const totalEnrollments = await classesCollection
          .aggregate([{ $group: { _id: null, total: { $sum: "$enrolled" } } }])
          .toArray();

        const enrolledCount = totalEnrollments[0]?.total || 0;

        res.send({
          totalUsers,
          totalClasses,
          totalEnrollments: enrolledCount,
        });
      } catch (err) {
        console.error("Failed to load website stats", err);
        res.status(500).send({ message: "Internal Server Error" });
      }
    });

    // ****************************************************************************///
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
