const { MongoClient, ServerApiVersion } = require('mongodb');
const express = require("express");
const app = express();
const cors = require("cors");
require("dotenv").config();
const port = process.env.PORT || 5001;

// middleware
app.use(cors());
app.use(express.json());

// Database Connection and collection
const uri = process.env.MONGODB_URL

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

async function run() {
  try {
    // Connect the client to the server	(optional starting in v4.7)
    await client.connect();
    const db = client.db("TeachNest");
    const usersCollection = db.collection('users');

    // Middlewares


    // Create user
     app.post("/users", async (req, res) => {
      try {
        const { email } = req.body;
        const userExist = await usersCollection.findOne({ email });
        if (userExist) {
          const updateUser = await usersCollection.updateOne(
            { email },
            { $set: { last_logged_in: new Date() }},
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







    // Send a ping to confirm a successful connection
    await client.db("admin").command({ ping: 1 });
    console.log("Pinged your deployment. You successfully connected to MongoDB!");
  } finally {
    // Ensures that the client will close when you finish/error
    // await client.close();
  }
}
run().catch(console.dir);

// Running server
app.get('/', async(req, res) => {
    res.send("Teach_Nest is running well!...")
})

app.listen(port, () => {
    console.log(`Server is running on http://localhost:${port}`)
})
