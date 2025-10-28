import mongoose, { Schema, Document, model, ObjectId } from "mongoose";

const chatSchema = new Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  projectId: { type: String, required: true },
  chatData: { type: Array },
});

const chatModel = model("chat-history", chatSchema);
export default chatModel;
