//+------------------------------------------------------------------+
//|                                                     BridgeEA.mq5 |
//|                        Headless Gold Portal MT5 Execution Bridge |
//+------------------------------------------------------------------+
#property copyright "TradingGoalTracker"
#property version   "1.00"

string g_goldSymbol = "";
ulong  g_lastSnapMs = 0;

string EscapeJson(string s)
{
   StringReplace(s, "\\", "\\\\");
   StringReplace(s, "\"", "\\\"");
   StringReplace(s, "\r", " ");
   StringReplace(s, "\n", " ");
   return s;
}

string ResolveGoldSymbol(string preferred = "")
{
   if(preferred != "")
   {
      if(SymbolSelect(preferred, true))
         return preferred;
   }
   if(g_goldSymbol != "" && SymbolSelect(g_goldSymbol, true))
      return g_goldSymbol;

   // SymbolSelect(.., true) asks the terminal to synchronise the symbol and can block for minutes
   // right after a restart ("initializing ... failed with code 0 (symbol synchronization timeout)").
   // Existence is instant and is all the EA needs: CopyRates pulls history for a symbol on its own.
   string candidates[] = {"XAUUSD", "XAUUSDm", "XAUUSDc", "XAUUSDm.", "XAUUSD.r", "XAUUSD.raw", "XAUUSD+", "XAUUSDpro", "GOLD", "XAU/USD"};
   for(int i = 0; i < ArraySize(candidates); i++)
   {
      if(SymbolInfoInteger(candidates[i], SYMBOL_EXIST))
      {
         g_goldSymbol = candidates[i];
         return g_goldSymbol;
      }
   }

   int total = SymbolsTotal(false);
   for(int i = 0; i < total; i++)
   {
      string name = SymbolName(i, false);
      string up = name;
      StringToUpper(up);
      if(StringFind(up, "XAUUSD") >= 0 || up == "GOLD")
      {
         SymbolSelect(name, true);
         g_goldSymbol = name;
         return g_goldSymbol;
      }
   }
   return Symbol();
}

ENUM_ORDER_TYPE_FILLING PickFillingMode(string sym)
{
   long mode = SymbolInfoInteger(sym, SYMBOL_FILLING_MODE);
   if((mode & SYMBOL_FILLING_FOK) == SYMBOL_FILLING_FOK)
      return ORDER_FILLING_FOK;
   if((mode & SYMBOL_FILLING_IOC) == SYMBOL_FILLING_IOC)
      return ORDER_FILLING_IOC;
   return ORDER_FILLING_RETURN;
}

void WriteOneFile(string finalName, string tmpName, string content, int flags)
{
   int h = FileOpen(tmpName, FILE_WRITE | FILE_TXT | FILE_ANSI | flags);
   if(h != INVALID_HANDLE)
   {
      FileWriteString(h, content);
      FileClose(h);
      FileMove(tmpName, flags, finalName, FILE_REWRITE | flags);
   }
}

// Two copies on purpose: FILE_COMMON is shared with the bridge but some terminal builds refuse
// writes there, while the per-instance MQL5/Files folder is always writable. The bridge reads both.
void WriteTextFileAtomic(string finalName, string tmpName, string content)
{
   WriteOneFile(finalName, tmpName, content, FILE_COMMON);
   WriteOneFile(finalName, tmpName, content, 0);
}


void WriteSnapshot()
{
   long login = AccountInfoInteger(ACCOUNT_LOGIN);
   bool conn = (bool)TerminalInfoInteger(TERMINAL_CONNECTED);
   string server = AccountInfoString(ACCOUNT_SERVER);
   string company = AccountInfoString(ACCOUNT_COMPANY);
   string currency = AccountInfoString(ACCOUNT_CURRENCY);
   double balance = AccountInfoDouble(ACCOUNT_BALANCE);
   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   double profit = AccountInfoDouble(ACCOUNT_PROFIT);
   double margin = AccountInfoDouble(ACCOUNT_MARGIN);
   double marginFree = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   double marginLevel = AccountInfoDouble(ACCOUNT_MARGIN_LEVEL);
   long leverage = AccountInfoInteger(ACCOUNT_LEVERAGE);
   bool tradeAllowed = (bool)AccountInfoInteger(ACCOUNT_TRADE_ALLOWED);

   string sym = ResolveGoldSymbol("");
   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   if(digits <= 0) digits = 2;
   double bid = SymbolInfoDouble(sym, SYMBOL_BID);
   double ask = SymbolInfoDouble(sym, SYMBOL_ASK);
   double mid = (bid > 0 && ask > 0) ? (bid + ask) / 2.0 : 0.0;
   double spread = (bid > 0 && ask > 0) ? MathMax(0.0, ask - bid) : 0.2;

   string posJson = "[";
   bool first = true;
   int totalPos = PositionsTotal();
   for(int i = 0; i < totalPos; i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      string psym = PositionGetString(POSITION_SYMBOL);
      if(sym != "" && psym != sym) continue;

      long ptype = PositionGetInteger(POSITION_TYPE);
      string side = (ptype == POSITION_TYPE_BUY) ? "BUY" : "SELL";
      double vol = PositionGetDouble(POSITION_VOLUME);
      double openPx = PositionGetDouble(POSITION_PRICE_OPEN);
      double curPx = PositionGetDouble(POSITION_PRICE_CURRENT);
      double sl = PositionGetDouble(POSITION_SL);
      double tp = PositionGetDouble(POSITION_TP);
      double pprofit = PositionGetDouble(POSITION_PROFIT);
      double pswap = PositionGetDouble(POSITION_SWAP);
      long openTimeMs = PositionGetInteger(POSITION_TIME_MSC);
      if(openTimeMs <= 0) openTimeMs = PositionGetInteger(POSITION_TIME) * 1000;
      string comment = PositionGetString(POSITION_COMMENT);
      if(comment == "") comment = "MT5";

      if(!first) posJson += ",";
      first = false;

      string slStr = (sl > 0) ? DoubleToString(sl, digits) : "null";
      string tpStr = (tp > 0) ? DoubleToString(tp, digits) : "null";
      posJson += StringFormat(
         "{\"positionId\":%I64u,\"symbol\":\"%s\",\"side\":\"%s\",\"lots\":%.2f,"
         "\"entryPrice\":%s,\"currentPrice\":%s,\"stopLoss\":%s,\"takeProfit\":%s,"
         "\"unrealizedPnl\":%.2f,\"swap\":%.2f,\"openTime\":%I64d,\"strategy\":\"%s\"}",
         ticket, EscapeJson(psym), side, vol,
         DoubleToString(openPx, digits), DoubleToString(curPx, digits), slStr, tpStr,
         pprofit + pswap, pswap, openTimeMs, EscapeJson(comment)
      );
   }
   posJson += "]";

   string json = StringFormat(
      "{\"connected\":%s,\"login\":%I64d,\"server\":\"%s\",\"company\":\"%s\",\"currency\":\"%s\","
      "\"balance\":%.2f,\"equity\":%.2f,\"unrealizedPnl\":%.2f,\"marginUsed\":%.2f,\"freeMargin\":%.2f,"
      "\"marginLevel\":%.2f,\"leverage\":%I64d,\"tradeAllowed\":%s,\"symbol\":\"%s\","
      "\"spot\":{\"bid\":%s,\"ask\":%s,\"mid\":%s,\"spread\":%s},\"positions\":%s,\"ts\":%I64d}",
      conn ? "true" : "false", login, EscapeJson(server), EscapeJson(company), EscapeJson(currency),
      balance, equity, profit, margin, marginFree,
      marginLevel, leverage, tradeAllowed ? "true" : "false", EscapeJson(sym),
      DoubleToString(bid, digits), DoubleToString(ask, digits), DoubleToString(mid, digits), DoubleToString(spread, digits),
      posJson, (long)TimeLocal()
   );

   WriteTextFileAtomic("bridge\\snapshot.json", "bridge\\snapshot.tmp", json);
}

// Broker rules for protective orders: a stop inside SYMBOL_TRADE_STOPS_LEVEL is rejected with
// 10016 (invalid stops). Round it out to the minimum instead of failing the whole entry, and
// refuse only when the levels are on the wrong side of the price or the margin will not cover it.
double MinStopDistance(string s)
{
   double point = SymbolInfoDouble(s, SYMBOL_POINT);
   if(point <= 0) point = 0.01;
   long stops = SymbolInfoInteger(s, SYMBOL_TRADE_STOPS_LEVEL);
   if(stops < 0) stops = 0;
   double spread = SymbolInfoDouble(s, SYMBOL_ASK) - SymbolInfoDouble(s, SYMBOL_BID);
   if(spread < 0) spread = 0;
   // Padded with the spread: a stop exactly at the broker minimum is rejected on the next tick.
   return (stops * point) + spread + (10 * point);
}

double ClampStop(bool isBuy, bool isSl, double price, double level, double minDist, int digits)
{
   if(level <= 0) return 0.0;
   if(isBuy)
   {
      if(isSl && level > price - minDist) return NormalizeDouble(price - minDist, digits);
      if(!isSl && level < price + minDist) return NormalizeDouble(price + minDist, digits);
   }
   else
   {
      if(isSl && level < price + minDist) return NormalizeDouble(price + minDist, digits);
      if(!isSl && level > price - minDist) return NormalizeDouble(price - minDist, digits);
   }
   return NormalizeDouble(level, digits);
}void HandleOrder(string id, string sym, string side, double lots, double sl, double tp, long magic, string comment)
{
   string rsym = ResolveGoldSymbol(sym);
   int digits = (int)SymbolInfoInteger(rsym, SYMBOL_DIGITS);
   if(digits <= 0) digits = 2;

   double volStep = SymbolInfoDouble(rsym, SYMBOL_VOLUME_STEP);
   double volMin = SymbolInfoDouble(rsym, SYMBOL_VOLUME_MIN);
   double volMax = SymbolInfoDouble(rsym, SYMBOL_VOLUME_MAX);
   if(volStep <= 0) volStep = 0.01;
   if(volMin <= 0) volMin = 0.01;
   if(volMax <= 0) volMax = 100.0;
   double adjLots = MathMax(volMin, MathMin(volMax, NormalizeDouble(MathRound(lots / volStep) * volStep, 2)));

   bool isBuy = (side == "BUY");
   double px = isBuy ? SymbolInfoDouble(rsym, SYMBOL_ASK) : SymbolInfoDouble(rsym, SYMBOL_BID);
   if(px <= 0)
   {
      WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp",
                          "{\"success\":false,\"error\":\"no price for " + rsym + " yet\"}");
      return;
   }

   // Every entry is protected: a stop is mandatory, and both levels are pushed out to the broker's
   // minimum distance so the server cannot answer 10016 (invalid stops).
   if(sl <= 0)
   {
      WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp",
                          "{\"success\":false,\"error\":\"stop loss is required for every entry\"}");
      return;
   }
   double minDist = MinStopDistance(rsym);
   double newSl = ClampStop(isBuy, true, px, sl, minDist, digits);
   double newTp = (tp > 0) ? ClampStop(isBuy, false, px, tp, minDist, digits) : 0.0;
   if(newTp > 0 && MathAbs(newTp - px) < minDist)
   {
      WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp",
                          "{\"success\":false,\"error\":\"take profit is inside the broker minimum distance\"}");
      return;
   }

   double marginNeeded = 0.0;
   if(!OrderCalcMargin(isBuy ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, rsym, adjLots, px, marginNeeded))
      marginNeeded = 0.0;
   double freeMargin = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   // Keep a quarter of equity as headroom: a position sized to the last cent gets closed by the
   // broker on a normal wiggle instead of by its stop loss.
   if(marginNeeded > 0 && freeMargin - marginNeeded < equity * 0.25)
   {
      string marginErr = StringFormat(
         "{\"success\":false,\"error\":\"insufficient free margin: need %.2f, have %.2f, equity %.2f\"}",
         marginNeeded, freeMargin, equity);
      WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp", marginErr);
      return;
   }

   MqlTradeRequest req;
   MqlTradeResult  res;
   ZeroMemory(req);
   ZeroMemory(res);

   req.action = TRADE_ACTION_DEAL;
   req.symbol = rsym;
   req.volume = adjLots;
   req.type = isBuy ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   req.price = NormalizeDouble(px, digits);
   req.deviation = 30;
   req.magic = (ulong)magic;
   req.comment = StringSubstr((comment == "" ? "GoldPortal" : comment), 0, 31);
   req.type_time = ORDER_TIME_GTC;
   req.type_filling = PickFillingMode(rsym);
   req.sl = newSl;
   if(newTp > 0) req.tp = newTp;

   bool ok = OrderSend(req, res);
   string out = "";
   if(!ok || (res.retcode != TRADE_RETCODE_DONE && res.retcode != TRADE_RETCODE_PLACED))
   {
      out = StringFormat("{\"success\":false,\"code\":%u,\"error\":\"%s\"}", res.retcode, EscapeJson(res.comment));
   }
   else
   {
      double fillPx = (res.price > 0) ? res.price : px;
      // A fill is only real when the position can be selected again; report its live levels.
      bool confirmed = PositionSelectByTicket(res.order);
      double liveSl = confirmed ? PositionGetDouble(POSITION_SL) : newSl;
      double liveTp = confirmed ? PositionGetDouble(POSITION_TP) : newTp;
      out = StringFormat("{\"success\":true,\"ticket\":%I64u,\"deal\":%I64u,\"lots\":%.2f,\"price\":%s,"
                         "\"symbol\":\"%s\",\"sl\":%s,\"tp\":%s,\"margin\":%.2f,\"marginLevel\":%.1f,\"confirmed\":%s}",
                         res.order, res.deal, adjLots, DoubleToString(fillPx, digits), EscapeJson(rsym),
                         DoubleToString(liveSl, digits), DoubleToString(liveTp, digits),
                         marginNeeded, AccountInfoDouble(ACCOUNT_MARGIN_LEVEL),
                         confirmed ? "true" : "false");
   }
   WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp", out);

}

// Broker-native OHLC. The portal must analyse the instrument it actually trades, not an
// exchange proxy priced in USDT (which runs ~$4 away from the broker feed at times).
void HandleCandles(string id, string sym, string tf, int count)
{
   MqlRates rates[];
   string rsym = ResolveGoldSymbol(sym);
   if(rsym == "")
   {
      WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp",
                          "{\"success\":false,\"error\":\"symbol not found\"}");
      return;
   }
   if(count <= 0 || count > 5000) count = 500;
   ENUM_TIMEFRAMES period = PERIOD_M5;
   if(tf == "1m") period = PERIOD_M1;
   else if(tf == "3m") period = PERIOD_M3;
   else if(tf == "5m") period = PERIOD_M5;
   else if(tf == "15m") period = PERIOD_M15;
   else if(tf == "30m") period = PERIOD_M30;
   else if(tf == "1h") period = PERIOD_H1;
   else if(tf == "4h") period = PERIOD_H4;
   else if(tf == "1d") period = PERIOD_D1;

   // Never force a symbol synchronisation here: it blocks the timer and MT5 then kills the EA.
   if(!SymbolInfoInteger(rsym, SYMBOL_EXIST))
   {
      WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp",
                          "{\"success\":false,\"error\":\"symbol select failed\"}");
      return;
   }

   // Never block inside OnTimer: the chart heartbeat and the snapshot writes live there.
   // Ask for a slice slightly older than what we need, which makes the terminal pull that
   // timeframe from the broker instead of waiting for the user to open such a chart manually.
   datetime now = TimeCurrent();
   int tfSecs = PeriodSeconds(period);
   if(tfSecs <= 0) tfSecs = 300;
   datetime from = now - (datetime)(count * tfSecs) - 3600;
   CopyRates(rsym, period, from, now, rates);
   ResetLastError();
   int got = CopyRates(rsym, period, 0, count * 4 + 100, rates);
   if(got <= 0)
   {
      WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp",
                          "{\"success\":false,\"retry\":1,\"error\":\"history still downloading\"}");
      return;
   }

   int start = (got > count) ? got - count : 0;
   int digits = (int)SymbolInfoInteger(rsym, SYMBOL_DIGITS);
   if(digits <= 0) digits = 2;

   string arr = "[";
   for(int i = start; i < got; i++)
   {
      if(i > start) arr += ",";
      arr += StringFormat("{\"time\":%I64d,\"open\":%s,\"high\":%s,\"low\":%s,\"close\":%s,\"volume\":%I64d}",
                          (long)rates[i].time,
                          DoubleToString(rates[i].open, digits),
                          DoubleToString(rates[i].high, digits),
                          DoubleToString(rates[i].low, digits),
                          DoubleToString(rates[i].close, digits),
                          (long)rates[i].tick_volume);
   }
   arr += "]";

   string out = StringFormat(
      "{\"success\":true,\"symbol\":\"%s\",\"timeframe\":\"%s\",\"count\":%d,\"serverTime\":%I64d,\"candles\":%s}",
      EscapeJson(rsym), EscapeJson(tf), got - start, (long)TimeCurrent() * 1000, arr);
   WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp", out);
}

void HandleAmend(string id, ulong ticket, double sl, double tp)
{
   if(!PositionSelectByTicket(ticket))
   {
      WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp",
                          "{\"success\":false,\"code\":404,\"error\":\"Position not found\"}");
      return;
   }
   string psym = PositionGetString(POSITION_SYMBOL);
   int digits = (int)SymbolInfoInteger(psym, SYMBOL_DIGITS);
   if(digits <= 0) digits = 2;

   double curSl = PositionGetDouble(POSITION_SL);
   double curTp = PositionGetDouble(POSITION_TP);
   double newSl = (sl > 0) ? NormalizeDouble(sl, digits) : curSl;
   double newTp = (tp > 0) ? NormalizeDouble(tp, digits) : curTp;

   // Same minimum-distance rule as a new entry, otherwise every tighten-to-breakeven amend is
   // refused with 10016 while the position keeps running unprotected.
   bool isBuyPos = ((ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
   double pxNow = isBuyPos ? SymbolInfoDouble(psym, SYMBOL_BID) : SymbolInfoDouble(psym, SYMBOL_ASK);
   double minDist = MinStopDistance(psym);
   if(newSl > 0) newSl = ClampStop(isBuyPos, true, pxNow, newSl, minDist, digits);
   if(newTp > 0) newTp = ClampStop(isBuyPos, false, pxNow, newTp, minDist, digits);

   MqlTradeRequest req;
   MqlTradeResult  res;
   ZeroMemory(req);
   ZeroMemory(res);

   req.action = TRADE_ACTION_SLTP;
   req.symbol = psym;
   req.position = ticket;
   req.sl = newSl;
   req.tp = newTp;

   bool ok = OrderSend(req, res);
   string out = "";
   if(!ok || res.retcode != TRADE_RETCODE_DONE)
      out = StringFormat("{\"success\":false,\"code\":%u,\"error\":\"%s\"}", res.retcode, EscapeJson(res.comment));
   else
      out = StringFormat("{\"success\":true,\"ticket\":%I64u,\"sl\":%s,\"tp\":%s}",
                         ticket, DoubleToString(newSl, digits), DoubleToString(newTp, digits));
   WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp", out);
}

void HandleClose(string id, ulong ticket, int pct)
{
   if(!PositionSelectByTicket(ticket))
   {
      WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp",
                          "{\"success\":false,\"code\":404,\"error\":\"Position not found\"}");
      return;
   }
   string psym = PositionGetString(POSITION_SYMBOL);
   int digits = (int)SymbolInfoInteger(psym, SYMBOL_DIGITS);
   if(digits <= 0) digits = 2;
   double posVol = PositionGetDouble(POSITION_VOLUME);
   double volStep = SymbolInfoDouble(psym, SYMBOL_VOLUME_STEP);
   double volMin = SymbolInfoDouble(psym, SYMBOL_VOLUME_MIN);
   if(volStep <= 0) volStep = 0.01;
   if(volMin <= 0) volMin = 0.01;

   double closeVol = (pct >= 99) ? posVol : MathMax(volMin, NormalizeDouble(MathRound((posVol * pct / 100.0) / volStep) * volStep, 2));
   closeVol = MathMin(posVol, closeVol);

   long ptype = PositionGetInteger(POSITION_TYPE);
   bool isBuyPos = (ptype == POSITION_TYPE_BUY);
   double px = isBuyPos ? SymbolInfoDouble(psym, SYMBOL_BID) : SymbolInfoDouble(psym, SYMBOL_ASK);

   MqlTradeRequest req;
   MqlTradeResult  res;
   ZeroMemory(req);
   ZeroMemory(res);

   req.action = TRADE_ACTION_DEAL;
   req.symbol = psym;
   req.volume = closeVol;
   req.type = isBuyPos ? ORDER_TYPE_SELL : ORDER_TYPE_BUY;
   req.position = ticket;
   req.price = NormalizeDouble(px, digits);
   req.deviation = 30;
   req.magic = (ulong)PositionGetInteger(POSITION_MAGIC);
   req.comment = "GoldPortal Close";
   req.type_time = ORDER_TIME_GTC;
   req.type_filling = PickFillingMode(psym);

   bool ok = OrderSend(req, res);
   string out = "";
   if(!ok || (res.retcode != TRADE_RETCODE_DONE && res.retcode != TRADE_RETCODE_PLACED))
      out = StringFormat("{\"success\":false,\"code\":%u,\"error\":\"%s\"}", res.retcode, EscapeJson(res.comment));
   else
      out = StringFormat("{\"success\":true,\"ticket\":%I64u,\"closedLots\":%.2f}", ticket, closeVol);
   WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp", out);
}

void HandleHistory(string id, int days)
{
   if(days < 1) days = 1;
   if(days > 90) days = 90;
   datetime toTime = TimeCurrent() + 7200;
   datetime fromTime = toTime - days * 86400;
   HistorySelect(fromTime, toTime);

   string dealsJson = "[";
   bool first = true;
   int total = HistoryDealsTotal();
   for(int i = 0; i < total; i++)
   {
      ulong dealTicket = HistoryDealGetTicket(i);
      if(dealTicket == 0) continue;
      long posId = HistoryDealGetInteger(dealTicket, DEAL_POSITION_ID);
      if(posId <= 0) continue;

      if(!first) dealsJson += ",";
      first = false;

      string sym = HistoryDealGetString(dealTicket, DEAL_SYMBOL);
      long entry = HistoryDealGetInteger(dealTicket, DEAL_ENTRY);
      long dtype = HistoryDealGetInteger(dealTicket, DEAL_TYPE);
      double vol = HistoryDealGetDouble(dealTicket, DEAL_VOLUME);
      double px = HistoryDealGetDouble(dealTicket, DEAL_PRICE);
      double profit = HistoryDealGetDouble(dealTicket, DEAL_PROFIT);
      double comm = HistoryDealGetDouble(dealTicket, DEAL_COMMISSION);
      double swap = HistoryDealGetDouble(dealTicket, DEAL_SWAP);
      long tmMs = HistoryDealGetInteger(dealTicket, DEAL_TIME_MSC);
      if(tmMs <= 0) tmMs = HistoryDealGetInteger(dealTicket, DEAL_TIME) * 1000;
      string comment = HistoryDealGetString(dealTicket, DEAL_COMMENT);

      dealsJson += StringFormat(
         "{\"ticket\":%I64u,\"positionId\":%I64d,\"symbol\":\"%s\",\"entry\":%I64d,\"type\":%I64d,"
         "\"volume\":%.2f,\"price\":%.5f,\"profit\":%.2f,\"commission\":%.4f,\"swap\":%.2f,\"timeMs\":%I64d,\"comment\":\"%s\"}",
         dealTicket, posId, EscapeJson(sym), entry, dtype, vol, px, profit, comm, swap, tmMs, EscapeJson(comment)
      );
   }
   dealsJson += "]";
   WriteTextFileAtomic("bridge\\res_" + id + ".json", "bridge\\res_" + id + ".tmp", "{\"success\":true,\"deals\":" + dealsJson + "}");
}

void ProcessCommand()
{
   int flags = FILE_COMMON;
   if(!FileIsExist("bridge\\cmd.txt", FILE_COMMON))
   {
      if(!FileIsExist("bridge\\cmd.txt", 0))
         return;
      flags = 0;
   }

   int h = FileOpen("bridge\\cmd.txt", FILE_READ | FILE_TXT | FILE_ANSI | flags);
   if(h == INVALID_HANDLE)
      return;

   string id = "", action = "", sym = "", side = "BUY", comment = "";
   double lots = 0.01, sl = 0.0, tp = 0.0;
   long magic = 77001;
   ulong ticket = 0;
   int pct = 100, days = 14, count = 500;
   string timeframe = "5m";

   while(!FileIsEnding(h))
   {
      string line = FileReadString(h);
      int eq = StringFind(line, "=");
      if(eq <= 0) continue;
      string k = StringSubstr(line, 0, eq);
      string v = StringSubstr(line, eq + 1);
      if(k == "id") id = v;
      else if(k == "action") action = v;
      else if(k == "symbol") sym = v;
      else if(k == "side") side = v;
      else if(k == "lots") lots = StringToDouble(v);
      else if(k == "sl") sl = StringToDouble(v);
      else if(k == "tp") tp = StringToDouble(v);
      else if(k == "magic") magic = StringToInteger(v);
      else if(k == "comment") comment = v;
      else if(k == "ticket") ticket = (ulong)StringToInteger(v);
      else if(k == "pct") pct = (int)StringToInteger(v);
      else if(k == "days") days = (int)StringToInteger(v);
      else if(k == "timeframe") timeframe = v;
      else if(k == "count") count = (int)StringToInteger(v);
   }
   FileClose(h);
   FileDelete("bridge\\cmd.txt", FILE_COMMON);
   FileDelete("bridge\\cmd.txt", 0);

   if(id == "") return;
   if(action == "order") HandleOrder(id, sym, side, lots, sl, tp, magic, comment);
   else if(action == "amend") HandleAmend(id, ticket, sl, tp);
   else if(action == "close") HandleClose(id, ticket, pct);
   else if(action == "history") HandleHistory(id, days);
   else if(action == "candles") HandleCandles(id, sym, timeframe, count);
   WriteSnapshot();
}

int OnInit()
{
   // Breadcrumb: if the terminal reports "loaded successfully" but never prints the final line,
   // this file shows exactly how far init got before Wine cancelled it.
   Print("BridgeEA init: start");
   // Breadcrumb written with the plainest possible call, before any helper runs: if this file
   // exists but no snapshot follows, the crash is inside WriteSnapshot, not in the loader.
   int boot = FileOpen("bridge\\boot.txt", FILE_WRITE | FILE_TXT | FILE_ANSI | FILE_COMMON);
   if(boot != INVALID_HANDLE)
   {
      FileWriteString(boot, "init-start " + IntegerToString((long)TimeLocal()));
      FileClose(boot);
   }
   bool folderOk = FolderCreate("bridge", FILE_COMMON);
   FolderCreate("bridge", 0);
   int folderErr = GetLastError();
   Print("BridgeEA init: FolderCreate=", folderOk, " err=", folderErr,
         " common=", TerminalInfoString(TERMINAL_COMMONDATA_PATH));
   ResolveGoldSymbol("");
   EventSetMillisecondTimer(50);
   WriteSnapshot();
   Print("BridgeEA init: snapshot written, snapshot=", FileIsExist("bridge\\snapshot.json", FILE_COMMON));
   Print("BridgeEA initialized for Gold Portal");
   int done = FileOpen("bridge\\boot.txt", FILE_WRITE | FILE_TXT | FILE_ANSI | FILE_COMMON);
   if(done != INVALID_HANDLE)
   {
      FileWriteString(done, "init-done " + IntegerToString((long)TimeLocal()));
      FileClose(done);
   }
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   EventKillTimer();
}

void OnTick()
{
   ProcessCommand();
   ulong nowMs = GetTickCount64();
   if(nowMs - g_lastSnapMs >= 100)
   {
      g_lastSnapMs = nowMs;
      WriteSnapshot();
   }
}

void OnTimer()
{
   ProcessCommand();
   ulong nowMs = GetTickCount64();
   if(nowMs - g_lastSnapMs >= 200)
   {
      g_lastSnapMs = nowMs;
      WriteSnapshot();
   }
}
//+------------------------------------------------------------------+
