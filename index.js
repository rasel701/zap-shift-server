const express = require("express");
const cors = require("cors");
require("dotenv").config();
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
const stripe = require("stripe")(process.env.STRIPE_SEC);
const app = express();
const port = 3000;

app.use(express.json());
app.use(cors());

const admin = require("firebase-admin");

const serviceAccount = require("./zap-shift-95a66-firebase.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const verifyFBToken = async (req, res, next) => {
  const token = req.headers.authorization;
  if (!token) {
    return res.status(401).send({ emssage: "unauthoized user" });
  }
  try {
    const idToken = token.split(" ")[1];
    const decoded = await admin.auth().verifyIdToken(idToken);
    req.decoded_email = decoded.email;
    next();
  } catch (error) {
    return res.status(401).send({ message: "Unauthorized access" });
  }
};

function generateTrackingId() {
  const prefix = "TRK"; // Tracking এর শুরুতে prefix
  const uniquePart = Date.now().toString(36); // Current timestamp কে base36 এ convert
  const randomPart = Math.random().toString(36).substring(2, 7).toUpperCase();

  return `${prefix}-${uniquePart}-${randomPart}`;
}

const url = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASSWORD}@cluster0.8tne59p.mongodb.net/?appName=Cluster0`;

const client = new MongoClient(url);

app.get("/", (req, res) => {
  res.send("zap is zhifting");
});

async function run() {
  try {
    // await client.connect();
    const db = client.db("zap_shift_db");
    const parcelsCollection = db.collection("parcels");
    const paymentCollection = db.collection("payments");
    const userCollection = db.collection("users");
    const ridersCollection = db.collection("riders");
    const trackingCollection = db.collection("trackings");

    // middle more with database access

    const verifyAdmin = async (req, res, next) => {
      const email = req.decoded_email;
      const query = { email };
      const user = await userCollection.findOne(query);
      if (!user || user.rols !== "admin") {
        return res.status(403).send({ message: "forbidden access" });
      }

      next();
    };

    const verifyRider = async (req, res, next) => {
      const email = req.decoded_email;
      const query = { email };
      const user = await userCollection.findOne(query);
      if (!user || user.rols !== "rider") {
        return res.status(403).send({ message: "forbidden access" });
      }

      next();
    };

    const logTracking = async (trackingId, status) => {
      const log = {
        trackingId,
        status,
        details: status.split("-").join(" "),
        createdAt: new Date(),
      };

      const result = await trackingCollection.insertOne(log);
      return result;
    };

    //rider related apis

    app.post("/riders", async (req, res) => {
      const rider = req.body;
      (rider.status = "pending"), (rider.createdAt = new Date());

      const result = await ridersCollection.insertOne(rider);
      res.send(result);
    });

    app.get("/riders", async (req, res) => {
      console.log(req.query);
      const { status, district, workStatus } = req.query;
      const query = {};
      if (status) {
        query.status = status;
      }
      if (district) {
        query.riderDistrict = district;
      }
      if (workStatus) {
        query.workStatus = workStatus;
      }

      console.log(query);
      const cursor = await ridersCollection.find(query).toArray();

      res.send(cursor);
    });

    app.get("/riders/delivery-per-day", async (req, res) => {
      const email = req.query.email;
      const pipeline = [
        {
          $match: {
            riderEmail: email,
            deliveryStatus: "parcel_delivered",
          },
        },
        {
          $lookup: {
            from: "trackings",
            localField: "trackingId",
            foreignField: "trackingId",
            as: "parcel_Tracking",
          },
        },
        {
          $unwind: "$parcel_Tracking",
        },
        {
          $addFields: {
            deliveryDay: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$parcel_Tracking.createdAt",
              },
            },
          },
        },
        {
          $group: {
            _id: "$deliveryDay",
            deliveredCount: { $sum: 1 },
          },
        },
      ];
      const result = await parcelsCollection.aggregate(pipeline).toArray();
      res.send(result);
    });

    app.patch("/riders/:id", verifyFBToken, verifyAdmin, async (req, res) => {
      const { id } = req.params;
      const status = req.body.status;
      const query = { _id: new ObjectId(id) };
      const updateDoc = {
        $set: {
          status: status,
          workStatus: "available",
        },
      };
      const result = await ridersCollection.updateOne(query, updateDoc);
      if (status === "approved") {
        const email = req.body.email;
        const userQuery = { email };
        const updateUser = {
          $set: {
            rols: "rider",
          },
        };
        const userResult = await userCollection.updateOne(
          userQuery,
          updateUser
        );
      }
      res.send(result);
    });

    app.delete("/riders/:id", async (req, res) => {
      const { id } = req.params;
      const query = { _id: new ObjectId(id) };
      const result = await ridersCollection.deleteOne(query);
      res.send(result);
    });

    // users related apis

    app.post("/users", async (req, res) => {
      const user = req.body;
      user.rols = "user";
      user.createdAt = new Date();
      const email = user.email;
      const userExist = await userCollection.findOne({ email });

      if (userExist) {
        return res.send({ message: "user exists" });
      }

      const result = await userCollection.insertOne(user);
      res.send(result);
    });

    app.get("/users", verifyFBToken, async (req, res) => {
      const search = req.query.search;
      console.log("search is ", search);
      const query = {};
      if (search) {
        query.$or = [
          { displayName: { $regex: search, $options: "i" } },
          { email: { $regex: search, $options: "i" } },
        ];
      }
      const result = await userCollection
        .find(query)
        .limit(4)
        .sort({ createdAt: -1 })
        .toArray();
      res.send(result);
    });

    app.get("/users/:id", async (req, res) => {
      const { id } = req.params;
    });

    // app.get("/users/:email", async (req, res) => {
    //   const email = req.params.email;
    //   console.log("admin user", email);
    //   const query = {
    //     email,
    //   };
    //   const user = await userCollection.findOne(query);
    //   res.send({ role: user?.rols || "user" });
    // });

    app.get("/users-admin/:email", async (req, res) => {
      const email = req.params.email;

      const query = {
        email,
      };
      const user = await userCollection.findOne(query);
      res.send({ role: user?.rols || "user" });
    });

    app.patch("/users/:id", verifyFBToken, verifyAdmin, async (req, res) => {
      const { id } = req.params;
      const roleInfo = req.body;
      const query = { _id: new ObjectId(id) };
      const updatedDoc = {
        $set: {
          rols: roleInfo.role,
        },
      };
      const result = await userCollection.updateOne(query, updatedDoc);
      res.send(result);
    });

    app.get("/parcels", async (req, res) => {
      const { email, deliveryStatus } = req.query;
      const query = {};
      if (email) {
        query.senderEmail = email;
      }
      if (deliveryStatus) {
        query.deliveryStatus = deliveryStatus;
      }
      const parcels = await parcelsCollection
        .find(query)
        .sort({ createdAt: -1 })
        .toArray();
      res.send(parcels);
    });
    app.get("/parcels/delivery-status/stats", async (req, res) => {
      const pipeline = [
        {
          $group: {
            _id: "$deliveryStatus",
            count: { $sum: 1 },
          },
        },
        {
          $project: {
            status: "$_id",
            count: 1,
            parcelName: 1,
          },
        },
      ];
      const result = await parcelsCollection.aggregate(pipeline).toArray();
      res.send(result);
    });

    app.get("/parcels/riders", async (req, res) => {
      const { riderEmail, deliveryStatus } = req.query;
      const query = {};
      if (riderEmail) {
        query.riderEmail = riderEmail;
      }
      if (deliveryStatus !== "parcel_delivered") {
        // query.deliveryStatus = { $in: ["driver_assigned", "rider_arriving"] };
        query.deliveryStatus = { $nin: ["parcel_delivered"] };
      } else {
        query.deliveryStatus = deliveryStatus;
      }
      const cursor = await parcelsCollection.find(query).toArray();
      console.log(cursor);
      res.send(cursor);
    });

    app.patch("/parcels/:id", async (req, res) => {
      const { riderId, riderName, riderEmail, trackingId } = req.body;
      console.log({ riderEmail, riderId, riderName });
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      // const x = await parcelsCollection.findOne(query);
      // const y = await ridersCollection.findOne(query);
      // console.log("rider is ", y);
      // res.send("Hello");

      const updatedDoc = {
        $set: {
          deliveryStatus: "driver_assigned",
          riderId: riderId,
          riderName: riderName,
          riderEmail: riderEmail,
        },
      };
      const result = await parcelsCollection.updateOne(query, updatedDoc);
      // rider updtate info

      const riderQuery = { _id: new ObjectId(riderId) };
      const riderUpdataDoc = {
        $set: {
          workStatus: "in_delivery",
        },
      };
      const riderResult = await ridersCollection.updateOne(
        riderQuery,
        riderUpdataDoc
      );

      logTracking(trackingId, "driver_assigned");

      res.send(riderResult);
    });

    app.patch("/parcels/:id/status", async (req, res) => {
      const { deliveryStatus, riderId, trackingId } = req.body;
      console.log(deliveryStatus);
      console.log(req.params.id);
      const query = { _id: new ObjectId(req.params.id) };
      const updatedDoc = {
        $set: {
          deliveryStatus: deliveryStatus,
        },
      };

      if (deliveryStatus === "parcel_delivered") {
        const Riderquery = { _id: new ObjectId(riderId) };
        const RiderupdateDoc = {
          $set: {
            workStatus: "available",
          },
        };
        const result = await ridersCollection.updateOne(
          Riderquery,
          RiderupdateDoc
        );
      }

      const result = await parcelsCollection.updateOne(query, updatedDoc);
      logTracking(trackingId, deliveryStatus);
      res.send(result);
    });

    app.post("/parcels", async (req, res) => {
      const parcel = req.body;
      const trackingId = generateTrackingId();
      parcel.createdAt = new Date();
      parcel.trackingId = trackingId;
      logTracking(trackingId, "parcel_created");
      const result = await parcelsCollection.insertOne(parcel);
      res.send(result);
    });

    app.get("/parcels/:id", async (req, res) => {
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      const result = await parcelsCollection.findOne(query);
      res.send(result);
    });

    app.delete("/parcels/:id", async (req, res) => {
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      const result = await parcelsCollection.deleteOne(query);
      res.send(result);
    });

    // payment related apis

    app.post("/payment-checkout-session", async (req, res) => {
      const paymentInfo = req.body;
      const amount = parseInt(paymentInfo.cost) * 100;
      const session = await stripe.checkout.sessions.create({
        line_items: [
          {
            price_data: {
              currency: "USD",
              unit_amount: amount,
              product_data: {
                name: `Please pay for : ${paymentInfo.parcelName}`,
              },
            },
            quantity: 1,
          },
        ],
        mode: "payment",
        metadata: {
          parcelId: paymentInfo.parcelId,
          parcelName: paymentInfo.parcelName,
          trackingId: paymentInfo.trackingId,
        },
        customer_email: paymentInfo.senderEmail,
        success_url: `${process.env.SITE_DOMAIN}/dashboard/payment-success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.SITE_DOMAIN}/dashboard/payment-cancelled`,
      });
      res.send({ url: session.url });
    });

    // old system

    // app.post("/create-checkout-session", async (req, res) => {
    //   const paymentInfo = req.body;
    //   const amount = parseInt(paymentInfo.cost) * 100;
    //   const session = await stripe.checkout.sessions.create({
    //     line_items: [
    //       {
    //         // Provide the exact Price ID (for example, price_1234) of the product you want to sell
    //         price_data: {
    //           currency: "USD",
    //           unit_amount: amount,
    //           product_data: {
    //             name: paymentInfo.parcelName,
    //           },
    //         },

    //         quantity: 1,
    //       },
    //     ],
    //     customer_email: paymentInfo.senderEmail,
    //     mode: "payment",
    //     metadata: {
    //       parcelId: paymentInfo.parcelId,
    //     },
    //     success_url: `${process.env.SITE_DOMAIN}/dashboard/payment-success`,
    //     cancel_url: `${process.env.SITE_DOMAIN}/dashboard/payment-cancelled`,
    //   });
    //   console.log(session);
    //   res.send({ url: session.url });
    // });

    // app.patch("/payment-success", async (req, res) => {
    //   const sessionId = req.query.session_id;
    //   const session = await stripe.checkout.sessions.retrieve(sessionId);
    //   console.log(session.customer_details.email);
    //   const trackingId = generateTrackingId();

    //   if (session.payment_status === "paid") {
    //     const email = session.customer_details.email;
    //     const query = { senderEmail: email };
    //     const update = {
    //       $set: {
    //         paymentStatus: "paid",
    //         trackingId: trackingId,
    //       },
    //     };
    //     const result = await parcelsCollection.updateOne(query, update);
    //     const payment = {
    //       amount: session.amount_total / 100,
    //       currency: session.currency,
    //       customer_email: session.customer_email,
    //       parcelName: session.parcelName,
    //       transactionId: session.payment_intent,
    //       paymentStatus: session.payment_status,
    //       paidAt: new Date(),
    //     };
    //     if (session.payment_status === "paid") {
    //       const resultPayment = await paymentCollection.insertOne(payment);
    //       res.send({
    //         success: true,
    //         modifyParcel: result,
    //         paymentInfo: resultPayment,
    //         trackingId,
    //         transactionId: session.payment_intent,
    //       });
    //     }
    //     res.send(result);
    //   }
    //   // res.send({ success: true });
    // });

    app.patch("/payment-success", async (req, res) => {
      try {
        const sessionId = req.query.session_id;
        const session = await stripe.checkout.sessions.retrieve(sessionId);

        const transactionId = session.payment_intent;
        const querys = { transactionId: transactionId };

        const paymentExist = await paymentCollection.findOne(querys);
        if (paymentExist) {
          return res.send({
            message: "already exists",
            transactionId,
            trackingId: paymentExist.trackingId,
          });
        }
        //
        const trackingId = session.metadata.trackingId;

        if (session.payment_status !== "paid") {
          return res.send({ success: false, message: "Payment not completed" });
        }

        console.log(session);
        const id = session.metadata.parcelId;
        // Parcel update
        const query = { _id: new ObjectId(id) };
        const update = {
          $set: {
            paymentStatus: "paid",
            trackingId: trackingId,
            deliveryStatus: "pending-pickup",
          },
        };

        logTracking(trackingId, "pending-pickup");
        const result = await parcelsCollection.updateOne(query, update);

        // Payment Info
        const payment = {
          amount: session.amount_total / 100,
          currency: session.currency,
          parcelId: session.metadata.parcelId,
          customer_email: session.customer_details.email,
          transactionId: session.payment_intent,
          paymentStatus: session.payment_status,
          paidAt: new Date(),
          trackingId,
        };

        const resultPayment = await paymentCollection.insertOne(payment);

        // Final single response
        return res.send({
          success: true,
          modifyParcel: result,
          paymentInfo: resultPayment,
          trackingId,
          transactionId: session.payment_intent,
        });
      } catch (error) {
        console.error(error);
        res.status(500).send({ success: false, error: error.message });
      }
    });

    app.get("/payments", verifyFBToken, async (req, res) => {
      const email = req.query.email;
      const query = {};

      if (email) {
        query.customer_email = email;
        if (email !== req.decoded_email) {
          return res.status(403).send({ message: "forbidden access" });
        }
      }
      const coursor = await paymentCollection
        .find(query)
        .sort({ paidAt: -1 })
        .toArray();
      res.send(coursor);
    });

    // tracing related api

    app.get("/trackings/:trackingId/logs", async (req, res) => {
      const trackingId = req.params.trackingId;
      const query = {};
      if (trackingId) {
        query.trackingId = trackingId;
      }
      const result = await trackingCollection.find(query).toArray();
      res.send(result);
    });

    // await client.db("admin").command({ ping: 1 });
    console.log(
      "Pinged your deployment. You successfully connected to MongoDB!"
    );
  } finally {
  }
}

run().catch(console.dir);

app.listen(port, () => {
  console.log(`Server is rounning on port ${port}`);
});

//
//
