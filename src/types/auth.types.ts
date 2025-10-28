export interface UserData {
  userName: string;
  email: string;
  password: string;
}

export interface Credentials {
  email: string;
  password?: string|any;
  otp?: string|any; // Optional for OTP-based login
}

export interface OtpCredentials {
  email: string;
  otp: string;
}

export interface UpdatePassword {
  password: string;
  token: string;
}
