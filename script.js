// ==================== CONFIGURATION ====================
const BACKEND_URL = 'https://your-backend-url.onrender.com';  // CHANGE after deploy
const TONCONNECT_MANIFEST_URL = 'https://yourdomain.com/tonconnect-manifest.json'; // CHANGE after deploy

// ==================== INITIALIZATION ====================
const tg = window.Telegram.WebApp;
tg.ready();
tg.expand();

let tonConnectUI = null;
let connectedWallet = null;
let userInitData = tg.initData || '';
let currentUser = null;
let adminId = '6054500299';  // your admin Telegram ID

// Extract user from initData if possible (fallback mock)
if (tg.initDataUnsafe && tg.initDataUnsafe.user) {
  currentUser = tg.initDataUnsafe.user;
}

// ==================== UI ELEMENTS ====================
const mainScreen = document.getElementById('mainScreen');
const successScreen = document.getElementById('successScreen');
const adminScreen = document.getElementById('adminScreen');
const connectWalletBtn = document.getElementById('connectWalletBtn');
const walletAddressDiv = document.getElementById('walletAddress');
const userForm = document.getElementById('userForm');
const submitBtn = document.getElementById('submitBtn');

// ==================== WALLET CONNECTION (TON Connect) ====================
function initTonConnect() {
  // TonConnectUI will not fully work without a domain – but we keep the code ready.
  try {
    tonConnectUI = new TON_CONNECT_UI.TonConnectUI({
      manifestUrl: TONCONNECT_MANIFEST_URL,
    });

    tonConnectUI.onStatusChange(wallet => {
      if (wallet) {
        connectedWallet = wallet.account.address;
        // Display wallet address
        walletAddressDiv.textContent = `Connected: ${connectedWallet.slice(0,6)}...${connectedWallet.slice(-4)}`;
        walletAddressDiv.classList.remove('hidden');
        // Show form
        userForm.classList.remove('hidden');
        connectWalletBtn.classList.add('hidden');
      }
    });
  } catch (e) {
    console.warn('TON Connect UI not initialised (domain needed).');
    // For testing: allow manual entry
    connectWalletBtn.addEventListener('click', () => {
      const manualAddr = prompt('Enter TON wallet address (simulate):');
      if (manualAddr && manualAddr.length > 10) {
        connectedWallet = manualAddr;
        walletAddressDiv.textContent = `Connected (test): ${manualAddr.slice(0,6)}...`;
        walletAddressDiv.classList.remove('hidden');
        userForm.classList.remove('hidden');
        connectWalletBtn.classList.add('hidden');
      }
    });
    return;
  }

  connectWalletBtn.addEventListener('click', () => {
    tonConnectUI.connectWallet();
  });
}

// ==================== FORM VALIDATION ====================
function validateField(fieldId, errorId, validator, errorMsg) {
  const input = document.getElementById(fieldId);
  const errorSpan = document.getElementById(errorId);
  const value = input.value.trim();
  if (validator(value)) {
    errorSpan.textContent = '';
    return true;
  } else {
    errorSpan.textContent = errorMsg;
    return false;
  }
}

function validateForm() {
  const isFirstName = validateField('firstName', 'firstNameError',
    v => v.length > 0, 'Required');
  const isLastName = validateField('lastName', 'lastNameError',
    v => v.length > 0, 'Required');
  const isAge = validateField('age', 'ageError',
    v => /^\d+$/.test(v) && parseInt(v) > 0 && parseInt(v) < 150, 'Enter valid age');
  const isEvm = validateField('evmWallet', 'evmError',
    v => /^0x[a-fA-F0-9]{40}$/.test(v), 'Invalid EVM address (0x...)');
  return isFirstName && isLastName && isAge && isEvm;
}

// Attach live validators
document.getElementById('firstName').addEventListener('input', () => validateField('firstName','firstNameError', v=>v.length>0, 'Required'));
document.getElementById('lastName').addEventListener('input', () => validateField('lastName','lastNameError', v=>v.length>0, 'Required'));
document.getElementById('age').addEventListener('input', () => validateField('age','ageError', v=>/^\d+$/.test(v) && parseInt(v)>0, 'Enter valid age'));
document.getElementById('evmWallet').addEventListener('input', () => validateField('evmWallet','evmError', v=>/^0x[a-fA-F0-9]{40}$/.test(v), 'Invalid EVM address'));

// ==================== SUBMISSION ====================
userForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!validateForm()) return;
  if (!connectedWallet) {
    alert('Please connect your wallet first');
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = 'Submitting...';

  const firstName = document.getElementById('firstName').value.trim();
  const lastName = document.getElementById('lastName').value.trim();
  const age = document.getElementById('age').value.trim();
  const evmWallet = document.getElementById('evmWallet').value.trim();

  // Get referral from URL params (?ref=TG_ID)
  const urlParams = new URLSearchParams(window.location.search);
  const referrer = urlParams.get('ref') || null;

  try {
    const response = await fetch(`${BACKEND_URL}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        initData: userInitData,
        firstName,
        lastName,
        age,
        evmWallet,
        tonWallet: connectedWallet,
        referrer
      })
    });

    const data = await response.json();
    if (!response.ok) {
      alert(data.error || 'Submission failed');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Secure my spot';
      return;
    }

    // Show success screen
    document.getElementById('positionNumber').textContent = data.position;
    document.getElementById('referralLink').textContent = `https://t.me/InitiumRobot?start=${data.tgId}`;
    mainScreen.classList.add('hidden');
    successScreen.classList.remove('hidden');

  } catch (err) {
    alert('Network error: ' + err.message);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Secure my spot';
  }
});

// Copy referral link
document.getElementById('copyReferral').addEventListener('click', () => {
  const link = document.getElementById('referralLink').textContent;
  navigator.clipboard.writeText(link).then(() => alert('Link copied!'));
});

// ==================== ADMIN PANEL ====================
async function loadAdminPanel() {
  if (!currentUser || currentUser.id.toString() !== adminId) return;
  adminScreen.classList.remove('hidden');
  await fetchUsers();
}

async function fetchUsers() {
  try {
    const res = await fetch(`${BACKEND_URL}/api/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: userInitData })
    });
    if (!res.ok) return;
    const users = await res.json();
    renderUserList(users);
  } catch (e) { console.error(e); }
}

function renderUserList(users) {
  const container = document.getElementById('userList');
  container.innerHTML = users.map(u => `
    <div class="user-item">
      <div>
        <strong>#${u.position}</strong> ${u.name} <br>
        <small>@${u.username || 'no'}</small> | TG: ${u.tgId}<br>
        <small>TON: ${u.tonWallet.slice(0,6)}... | EVM: ${u.evmWallet.slice(0,6)}...</small>
      </div>
      <button class="ban-btn" data-userid="${u.tgId}">Ban</button>
    </div>
  `).join('');

  // Attach ban handlers
  document.querySelectorAll('.ban-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const userId = btn.dataset.userid;
      if (!confirm(`Ban user ${userId}?`)) return;
      await fetch(`${BACKEND_URL}/api/admin/ban`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData: userInitData, userId })
      });
      fetchUsers(); // refresh list
    });
  });
}

document.getElementById('refreshUsers').addEventListener('click', fetchUsers);

// ==================== STARTUP ====================
initTonConnect();
mainScreen.classList.remove('hidden');
setTimeout(loadAdminPanel, 500);