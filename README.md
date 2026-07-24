# NexCode 🚀

NexCode is a web-based code execution platform. It features a React frontend, a Node.js/WebSocket backend, and a fully isolated Dockerized Linux environment for safely compiling and running user code (C, Java, and JavaScript).

## 🛠️ Prerequisites

Before you begin, ensure you have the following installed on your machine:
* **[Node.js](https://nodejs.org/)** (v18 or higher recommended)
* **[Git](https://git-scm.com/)**
* **[Docker Desktop](https://www.docker.com/products/docker-desktop/)** 
  * *Windows Users:* Ensure WSL 2 backend is enabled in Docker settings.
  * *Important:* Docker Desktop must be running in the background before starting the backend server.

---

## 💻 Local Setup & Installation

**1. Clone the repository**
```bash
git clone <YOUR_GITHUB_REPO_URL_HERE>
cd NexCode

**2. Install Frontend Dependencies**
# In the root directory (or your specific frontend folder)
npm install

**3. Install Backend Dependencies**
cd backend
npm install
cd ..

To safely execute code, NexCode requires a custom Ubuntu image pre-configured with GCC (C), OpenJDK (Java), and Node.js (JavaScript).
You only need to build this image once.
Ensure Docker Desktop is running.
Open a terminal in the root NexCode folder (where the Dockerfile is located).

Run the following build command:
docker build -t nexcode-env .

🚀 Running the Application
You will need two separate terminal windows to run both the client and the server simultaneously.

Terminal 1: Start the Backend Server

Bash
# From the root directory
cd backend
node server.js
Terminal 2: Start the Frontend React App

Bash
# From the root directory
npm run dev

🤝 Contribution Guidelines
To prevent conflicts on the main branch, all developers must work on their own branches and submit Pull Requests.

1. Pull the latest changes before starting work:

Bash
git switch main
git pull origin main
2. Create a new branch for your feature:

Bash
git switch -c feature-name
3. Commit and push your changes:

Bash
git add .
git commit -m "feat: description of what you added"
git push -u origin feature-name
4. Create a Pull Request (PR):
Go to the GitHub repository online and click Compare & pull request to merge your branch into main.


***

### How to add this to your project right now:
1. In VS Code, create a new file in your root folder and name it `README.md`.
2. Paste the text above into it.
3. Replace `<YOUR_GITHUB_REPO_URL_HERE>` under step 1 with your actual GitHub link.
4. Run `git add README.md`, commit it, and push it to your branch!
