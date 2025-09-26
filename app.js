import express from "express";
import cors from "cors";
import { MongoClient, ObjectId } from "mongodb";

const app = express();
app.use(express.json());
app.use(cors({ origin: "*" })); // en prod limita a tu dominio

const { MONGO_URI, DB_NAME = "cheese_shop", PORT = 8080 } = process.env;
const client = new MongoClient(MONGO_URI);
await client.connect();
const db = client.db(DB_NAME);

// -------- catálogo ----------
app.get("/catalog/products", async (req, res) => {
  const { category, q, inStock, limit=24, skip=0, priceMin, priceMax } = req.query;
  const filt = {};
  if (category) filt.category = String(category);
  if (q) filt.name = { $regex: String(q), $options: "i" };
  if (inStock === "true") filt.stock = { $gt: 0 };
  if (priceMin || priceMax) {
    filt.price = {};
    if (priceMin) filt.price.$gte = Number(priceMin);
    if (priceMax) filt.price.$lte = Number(priceMax);
  }
  const cur = db.collection("products").find(filt).skip(Number(skip)).limit(Number(limit));
  const items = await cur.toArray();
  res.json(items.map(p => ({
    id: String(p._id), slug: p.slug, type: "producto", name: p.name, price: p.price,
    image: p.imageUrl, inStock: (p.stock||0) > 0, category: p.category, ...p.attrs
  })));
});

app.get("/catalog/bundles", async (req, res) => {
  const { limit=24, skip=0 } = req.query;
  const cur = db.collection("bundles").find({ type: "bandeja" }).skip(Number(skip)).limit(Number(limit));
  const items = await cur.toArray();
  res.json(items.map(b => ({
    id: String(b._id), slug: b.slug, type: "bandeja", name: b.name, price: b.price,
    image: b.imageUrl, inStock: true, items: b.items
  })));
});

app.get("/catalog/combinations", async (req, res) => {
  const { limit=24, skip=0 } = req.query;
  const cur = db.collection("bundles").find({ type: "combinacion" }).skip(Number(skip)).limit(Number(limit));
  const items = await cur.toArray();
  res.json(items.map(c => ({
    id: String(c._id), slug: c.slug, type: "combinacion", name: c.name, price: c.price,
    image: c.imageUrl, inStock: true, ...c.maridaje, queso: c.queso
  })));
});

app.get("/catalog/detail/:type/:slug", async (req, res) => {
  const { type, slug } = req.params;
  if (type === "producto") {
    const p = await db.collection("products").findOne({ slug });
    if (!p) return res.status(404).json({ error:"Not found" });
    return res.json({ id:String(p._id), slug:p.slug, type:"producto", name:p.name, price:p.price,
      image:p.imageUrl, inStock:(p.stock||0)>0, category:p.category, ...p.attrs });
  }
  if (type === "bandeja" || type === "combinacion") {
    const b = await db.collection("bundles").findOne({ slug, type });
    if (!b) return res.status(404).json({ error:"Not found" });
    return res.json({ id:String(b._id), slug:b.slug, type:b.type, name:b.name, price:b.price,
      image:b.imageUrl, items:b.items, maridaje:b.maridaje, queso:b.queso });
  }
  return res.status(400).json({ error:"type inválido" });
});

// -------- recomendaciones / maridaje ----------
app.get("/recs/pairing", async (req, res) => {
  const { productSlug } = req.query;
  const p = await db.collection("products").findOne({ slug: String(productSlug) });
  if (!p) return res.status(404).json({ error:"Producto no encontrado" });
  const sabor = p?.sabor || p?.attrs?.sabor;
  const tipoVino = (sabor === "suave") ? "blanco" : "tinto";
  const bundles = await db.collection("bundles").find({ type: { $in:["bandeja","combinacion"] }, "maridaje.tipoVino": tipoVino })
    .project({ name:1, slug:1, price:1, imageUrl:1, maridaje:1 }).limit(8).toArray();
  res.json({
    pairing: { bebida:"vino", tipoVino },
    suggestedBundles: bundles.map(x => ({ name:x.name, slug:x.slug, price:x.price, image:x.imageUrl, maridaje:x.maridaje }))
  });
});

app.get("/recs/recommendations", async (req, res) => {
  const { productId, limit=6 } = req.query;
  const pid = new ObjectId(String(productId));
  const recs = await db.collection("orders").aggregate([
    { $match: { "items.productId": pid } },
    { $unwind: "$items" },
    { $match: { "items.productId": { $ne: pid } } },
    { $group: { _id: "$items.productId", count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: Number(limit) },
    { $lookup: { from: "products", localField: "_id", foreignField: "_id", as: "p" } },
    { $unwind: "$p" },
    { $project: { productId: "$_id", count:1, name:"$p.name", slug:"$p.slug",
      price:"$p.price", image:"$p.imageUrl", inStock:"$p.inStock", category:"$p.category" } }
  ]).toArray();
  res.json({ recommendations: recs });
});

app.get("/healthz", (_,res)=>res.send("ok"));
app.listen(PORT, ()=>console.log("recs-catalog up on", PORT));
