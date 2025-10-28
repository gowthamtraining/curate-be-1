import mongoose from "mongoose";
const changesSchema = new mongoose.Schema({
  file: {
    type: String,
  },
  diff: {
    type: String,
  },
});
const MessageSchema = new mongoose.Schema({
  role: {
    type: String,
    enum: ["user", "assistant"],
    required: true,
  },
  filesSummary: [changesSchema],
  changes: [changesSchema],
  content: {
    type: String,
    required: true,
  },
  deployedDomainUrl: String,
  deployedCurateUrl: String,
  projectContent: String,
  time: {
    type: Date,
    default: Date.now,
  },
});

const ChatSchema = new mongoose.Schema({
  projectId: {
    type: String,
    required: true,
    unique: true,
  },

  messages: [MessageSchema],
});

export const Chat = mongoose.model("Chat", ChatSchema);
