/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: "/api/:path*",
          destination: "http://api:8000/api/:path*"
        }
      ]
    };
  }
};

export default nextConfig;
